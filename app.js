// Global interval variables
let overdueInterval;
let dueTimeInterval;
const DUE_TIME_CHECK_MS = 60 * 1000; // Day-rollover runs every minute, independent of alarm frequency

// Score for popped bubbles
const SCORE_KEY = 'bubblePopScore';

function loadScore() {
  const saved = localStorage.getItem(SCORE_KEY);
  return saved ? parseInt(saved, 10) : 0;
}

function saveScore(score) {
  localStorage.setItem(SCORE_KEY, score.toString());
}

function updateScoreDisplay() {
  const scoreEl = document.getElementById('score-value');
  if (scoreEl) {
    scoreEl.textContent = loadScore();
  }
}

function incrementScore() {
  const newScore = loadScore() + 1;
  saveScore(newScore);
  updateScoreDisplay();
}

// Toggle for change document title
let titleBlinkInterval = null;

// Connection status
const dot = document.getElementById('statusDot');
const text = document.getElementById('statusText');

// Connection status Terminal
const dotTerminal = document.getElementById('statusDotTerminal');
const textTerminal = document.getElementById('statusTextTerminal');

// Connection colour
const vividSkyBlue = "#00b9fe";
const greenPrimary = "#4CAF50";

// Session (in-memory) credentials when user clicks “Use”
let sessionTelegram = { botToken: null, chatId: null, toggle: "OFF" };

// Telegram polling state: taskId -> { messageId, intervalId, lastUpdateId }
let telegramPollingState = {};

// Exponential backoff delays for Telegram notifications (in minutes): 2, 4, 8, 16, 32, 64, 128, then 256
const TELEGRAM_BACKOFF_DELAYS = [2, 4, 8, 16, 32, 64, 128, 256];

// Helper: Get notification state for a task
function getTaskNotificationState(taskId) {
  const state = localStorage.getItem(`telegramNotify_${taskId}`);
  return state ? JSON.parse(state) : null;
}

// Helper: Save notification state for a task
function saveTaskNotificationState(taskId, state) {
  localStorage.setItem(`telegramNotify_${taskId}`, JSON.stringify(state));
}

// Helper: Clear notification state for a task
function clearTaskNotificationState(taskId) {
  localStorage.removeItem(`telegramNotify_${taskId}`);
}

// Helper: Check if we should send a Telegram notification for a task
function shouldSendTelegramNotification(taskId) {
  const now = Date.now();
  const state = getTaskNotificationState(taskId);
  
  if (!state) {
    // First notification - always send
    return true;
  }
  
  const sendCount = state.sendCount || 0;
  const lastSent = state.lastSent || 0;
  
  // Get the appropriate delay based on send count
  let delayMinutes;
  if (sendCount < TELEGRAM_BACKOFF_DELAYS.length) {
    delayMinutes = TELEGRAM_BACKOFF_DELAYS[sendCount - 1]; // -1 because first notification is sendCount=1
  } else {
    delayMinutes = 256; // After 128, always 256
  }
  
  const delayMs = delayMinutes * 60 * 1000;
  const timeSinceLastSent = now - lastSent;
  
  return timeSinceLastSent >= delayMs;
}

// Helper: Get reminder text based on notification count
function getReminderText(sendCount) {
  if (!sendCount || sendCount <= 1) return "";
  if (sendCount === 2) return " (Reminder 1)";
  return ` (Reminder ${sendCount - 1})`;
}

// Function to load check frequency from localStorage, default to 1 minute if not set
function loadCheckFrequency() {
  return localStorage.getItem('checkFrequency') || "1";
}

// Function to save check frequency to localStorage
function saveCheckFrequency(frequency) {
  localStorage.setItem('checkFrequency', frequency);
}

// Function to set up intervals based on selected frequency
function setupIntervals() {
  // Clear any existing intervals
  if (overdueInterval) clearInterval(overdueInterval);
  if (dueTimeInterval) clearInterval(dueTimeInterval);

  // Get selected frequency (value in minutes)
  const frequencyDropdown = document.getElementById('check-frequency');
  const frequencyMinutes = parseInt(frequencyDropdown.value, 10);
  const frequencyMs = frequencyMinutes * 60000;

  // Save the selected frequency
  saveCheckFrequency(frequencyDropdown.value);

  // Alarms follow the user's frequency; day-rollover stays on its own 1-minute
  // cadence so stale tasks roll promptly even at a 10-minute alarm frequency.
  overdueInterval = setInterval(checkOverdueTasks, frequencyMs);
  dueTimeInterval = setInterval(checkDueTime, DUE_TIME_CHECK_MS);
}

// Roll stale tasks immediately on load, not after the first interval tick.
function rollOverStaleTasksOnLoad() {
  checkDueTime();
  renderTasks();
}

document.addEventListener("DOMContentLoaded", () => {
  const frequencyDropdown = document.getElementById('check-frequency');
  frequencyDropdown.value = loadCheckFrequency();
  rollOverStaleTasksOnLoad();
  setupIntervals();
});

// Catch up on return: the tab may have been closed/suspended across midnight.
window.addEventListener('focus', rollOverStaleTasksOnLoad);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) rollOverStaleTasksOnLoad();
});

// Listen to changes in the frequency dropdown
document.getElementById('check-frequency').addEventListener('change', setupIntervals);

// Helper: get tasks from localStorage
function getTasks() {
  const tasksJSON = localStorage.getItem('tasks');
  const tasks = tasksJSON ? JSON.parse(tasksJSON) : [];
  let changed = false;
  tasks.forEach(task => {
    if (!Array.isArray(task.activeDays) || task.activeDays.length === 0) {
      task.activeDays = [0, 1, 2, 3, 4, 5, 6];
      changed = true;
    }
  });
  if (changed) {
    saveTasks(tasks);
  }
  return tasks;
}

let isUpdatingFromSSE = false;

// Helper: save tasks to localStorage
function saveTasks(tasks) {
  localStorage.setItem('tasks', JSON.stringify(tasks));
}

// Helper: generate a unique id (using timestamp + random component)
function generateId() {
  return Date.now().toString() + Math.floor(Math.random() * 10000).toString();
}

const WEEK_DAYS = [
  { label: "Mon", value: 1 },
  { label: "Tue", value: 2 },
  { label: "Wed", value: 3 },
  { label: "Thu", value: 4 },
  { label: "Fri", value: 5 },
  { label: "Sat", value: 6 },
  { label: "Sun", value: 0 }
];

// Single source of truth for the available ring sounds (files live in /sound).
const RING_SOUNDS = [
  { key: "alarm", label: "Half-Life" },
  { key: "SteamA", label: "🕳Steam" },
  { key: "ye", label: "😎" },
  { key: "ashley", label: "ASHLEY" },
  { key: "bell", label: "bell" },
  { key: "bell2", label: "bell2" },
  { key: "bell3", label: "bell3" },
  { key: "BigSub", label: "Big Sub" },
  { key: "mint", label: "Linux mint" },
  { key: "cat-meow", label: "Cat" },
  { key: "gong", label: "Gong" },
  { key: "notification", label: "Notification" },
  { key: "Ohhnooo", label: "Ohhnooo" },
  { key: "ring", label: "Ring" },
  { key: "sub", label: "Sub" },
  { key: "vibration", label: "Vibration" },
  { key: "violin-sound", label: "Violin-sound" },
  { key: "Cosco", label: "Cosco" },
  { key: "Detector-beep", label: "Detector" },
  { key: "Give_me", label: "Give Me" },
  { key: "yeehaw", label: "Yeehaw" },
  { key: "angklung", label: "AngKlung" }
];

// The global default sound chosen in Settings (used when a task has no own sound).
function defaultRingSound() {
  return localStorage.getItem("ringSound") || "alarm";
}

// Resolve the sound a task should use, falling back to the global default.
function resolveTaskSound(task) {
  return (task && task.sound && task.sound !== "default") ? task.sound : defaultRingSound();
}

function soundLabel(key) {
  const found = RING_SOUNDS.find(s => s.key === key);
  return found ? found.label : key;
}

// Build <option> markup for a per-task sound select (includes the "default" choice).
function soundOptionsHtml(selected) {
  const isDefault = !selected || selected === "default";
  let html = `<option value="default"${isDefault ? " selected" : ""}>Default (${soundLabel(defaultRingSound())})</option>`;
  RING_SOUNDS.forEach(s => {
    html += `<option value="${s.key}"${selected === s.key ? " selected" : ""}>${s.label}</option>`;
  });
  return html;
}

function isTaskActiveOnDay(task, dayIndex) {
  if (!Array.isArray(task.activeDays) || task.activeDays.length === 0) return true;
  return task.activeDays.includes(dayIndex);
}

// Escape user-provided text before injecting it into innerHTML.
function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isTaskActiveToday(task) {
  return isTaskActiveOnDay(task, new Date().getDay());
}

function formatActiveDays(activeDays) {
  if (!Array.isArray(activeDays) || activeDays.length === 0 || activeDays.length === 7) {
    return "Every day";
  }
  const dayLabels = WEEK_DAYS.filter(d => activeDays.includes(d.value)).map(d => d.label);
  return dayLabels.join(" ");
}

function getNextActiveDate(task, fromDate) {
  for (let i = 0; i < 7; i++) {
    const candidate = new Date(fromDate);
    candidate.setDate(fromDate.getDate() + i);
    if (isTaskActiveOnDay(task, candidate.getDay())) {
      return candidate;
    }
  }
  return new Date(fromDate);
}

// Preset tasks definitions that's needs adjustment
const presetTasks = {
  training: [
    { time: "05:00", name: "Wake up" },
    { time: "05:15", name: "Drink 500ml water" },
    { time: "05:30", name: "Dynamic stretching" },
    { time: "05:45", name: "Cardio warm-up" },
    { time: "06:00", name: "Main workout" },
    { time: "07:00", name: "Cool down" },
    { time: "07:15", name: "Protein shake" },
    { time: "07:30", name: "Shower" },
    { time: "08:00", name: "Healthy breakfast" }
  ],

  learning: [
    { time: "09:00", name: "Set daily learning goals" },
    { time: "09:15", name: "Read technical material" },
    { time: "10:15", name: "Take detailed notes" },
    { time: "10:45", name: "Rest eyes - look at distance" },
    { time: "11:00", name: "Practice exercises" },
    { time: "12:00", name: "Lunch break" },
    { time: "13:00", name: "Review morning materials" },
    { time: "14:00", name: "Deep work session" },
    { time: "15:30", name: "Take a walk - process information" }
  ],

  motivational: [
    { time: "06:30", name: "Good morning! You're up and making progress!" },
    { time: "08:30", name: "Great start to the day - keep the momentum!" },
    { time: "10:30", name: "Stay focused, you're doing fantastic work!" },
    { time: "12:30", name: "Halfway through the day - you got this!" },
    { time: "14:30", name: "Your dedication is inspiring!" },
    { time: "16:30", name: "Push through - excellence takes persistence!" },
    { time: "18:30", name: "Reflect on today's wins, big and small" },
    { time: "20:30", name: "Wind down - you've earned your rest" }
  ],

  productivity: [
    { time: "08:30", name: "Plan your day and set priorities" },
    { time: "09:00", name: "Focus on most important task" },
    { time: "10:30", name: "Check and respond to urgent emails" },
    { time: "11:00", name: "Second important task" },
    { time: "12:30", name: "Reflect on morning progress" },
    { time: "13:30", name: "Third important task" },
    { time: "15:00", name: "Quick administrative work" },
    { time: "16:00", name: "Plan for tomorrow" },
    { time: "17:00", name: "Review day's accomplishments" }
  ],

  wellness: [
    { time: "07:00", name: "Morning meditation" },
    { time: "10:00", name: "Hydration check" },
    { time: "12:00", name: "Mindful eating lunch" },
    { time: "14:00", name: "Quick breathing exercise" },
    { time: "15:30", name: "Stretch break" },
    { time: "17:00", name: "Evening walk" },
    { time: "19:00", name: "Screen-free time" },
    { time: "21:00", name: "Evening reflection" },
    { time: "22:00", name: "Sleep preparation routine" }
  ],

  work: [
    { time: "10:00", name: "Eye's break" },
    { time: "12:30", name: "OTL" },
    { time: "13:00", name: "Break" },
    { time: "15:30", name: "Eye's break" },
    { time: "17:30", name: "Take that walk!" },
  ],

  work2: [
    { time: "09:10", name: "Emails" },
    { time: "10:30", name: "Coffee break" },
    { time: "11:30", name: "20 20 20 rule" },
    { time: "13:00", name: "Break" },
    { time: "15:30", name: "Eye's break" },
    { time: "16:30", name: "Update Kimble" },
    { time: "17:00", name: "Drink Water" },
    { time: "18:00", name: "Take that walk!" },
  ]
};

// --- Page Title Mode ---
function savePageTitleMode(mode) {
  localStorage.setItem('pageTitleMode', mode);
}

function loadPageTitleMode() {
  return localStorage.getItem('pageTitleMode') || 'blinkingTitle';
}

// On page load, select the radio button saved in localStorage
document.addEventListener('DOMContentLoaded', () => {
  const savedMode = loadPageTitleMode();
  const radio = document.querySelector(`input[name="pageTitle"][value="${savedMode}"]`);
  if (radio) {
    radio.checked = true;
  }
});


// Listen for changes to the radio buttons
document.querySelectorAll('input[name="pageTitle"]').forEach(radio => {
  radio.addEventListener('change', (e) => {
    const selected = e.target.value;
    savePageTitleMode(selected);

    // Stop any active interval immediately if switching modes
    if (titleBlinkInterval) {
      clearInterval(titleBlinkInterval);
      titleBlinkInterval = null;
    }
    document.title = `Did I take it?`;
    checkOverdueTasks(); // immediately apply new mode
  });
});

// Render the task list on the page
function renderTasks() {
  const tasks = getTasks();
  const list = document.getElementById('task-list');
  list.innerHTML = '';

  // Sort tasks by dueTime (earlier due times first)
  tasks.sort((a, b) => new Date(a.dueTime) - new Date(b.dueTime));

  tasks.forEach(task => {
    const activeToday = isTaskActiveToday(task);
    const li = document.createElement('li');
    if (!activeToday) {
      li.classList.add('inactive-task');
    }
    li.innerHTML = `
      <div class="container">
        <div>
          <input type="checkbox" id="task-${task.id}" ${task.checked ? 'checked' : ''} onchange="toggleTask('${task.id}', this.checked)">
        </div>
        <div>
          <label for="task-${task.id}">
            <span>${escapeHtml(task.name)} (${activeToday ? `Due: ${new Date(task.dueTime).toLocaleTimeString([], {hour: '2-digit', minute:'2-digit', hour12: false})}` : 'Inactive today'})</span>
            <span class="task-days">Active: ${formatActiveDays(task.activeDays)}</span>
          </label>
        </div>
        <div>
          <label class="task-sound-label" title="Ring-sound for this task">Ring:
            <select class="task-sound-select" onchange="updateTaskSound('${task.id}', this.value)">
              ${soundOptionsHtml(task.sound)}
            </select>
          </label>
          <button onclick="editTask('${task.id}')" class="editButton">Edit</button>
          <button onclick="toggleDaysEditor('${task.id}')" class="editButton">Days</button>
          <button onclick="deleteTask('${task.id}')" class="deleteButton">Delete</button>
        </div>
      </div>
      <div id="days-editor-${task.id}" class="day-editor" aria-label="Edit active days">
        ${WEEK_DAYS.map(d => {
          const checked = task.activeDays && task.activeDays.includes(d.value) ? 'checked' : '';
          return `<label><input type="checkbox" onchange="updateTaskDays('${task.id}', ${d.value}, this.checked)" ${checked}>${d.label}</label>`;
        }).join('')}
      </div>
      ${task.alarmTriggered && activeToday ? '<strong style="color:red;"> Unfinished Task!</strong>' : ''}
    `;
    list.appendChild(li);
  });
}

function toggleDaysEditor(id) {
  const editor = document.getElementById(`days-editor-${id}`);
  if (!editor) return;
  editor.classList.toggle('show');
}

function updateTaskDays(id, dayValue, checked) {
  const tasks = getTasks();
  const task = tasks.find(t => t.id === id);
  if (!task) return;
  if (!Array.isArray(task.activeDays) || task.activeDays.length === 0) {
    task.activeDays = [0, 1, 2, 3, 4, 5, 6];
  }
  if (checked) {
    if (!task.activeDays.includes(dayValue)) {
      task.activeDays.push(dayValue);
    }
  } else {
    task.activeDays = task.activeDays.filter(d => d !== dayValue);
  }
  if (task.activeDays.length === 0) {
    task.activeDays = [0, 1, 2, 3, 4, 5, 6];
  }
  saveTasks(tasks);
  renderTasks();
  checkOverdueTasks();
}

// Change the ring sound assigned to a single task ("default" = use Settings sound)
function updateTaskSound(id, value) {
  const tasks = getTasks();
  const task = tasks.find(t => t.id === id);
  if (!task) return;
  task.sound = value || "default";
  saveTasks(tasks);
  renderTasks();
}

// Toggle a task's checked state
function toggleTask(id, checked) {
  const tasks = getTasks();
  const task = tasks.find(t => t.id === id);
  if (task) {
    task.checked = checked;
    if (checked) {
      task.alarmTriggered = false;
      clearTaskNotificationState(id);
      stopTelegramPolling(id);
    }
    saveTasks(tasks);
    renderTasks();
    checkOverdueTasks();
  }
}

// Delete a task
function deleteTask(id) {
  let tasks = getTasks();
  tasks = tasks.filter(t => t.id !== id);
  // Drop orphaned notification state + polling for the deleted task
  clearTaskNotificationState(id);
  stopTelegramPolling(id);
  saveTasks(tasks);
  renderTasks();
}

// Edit a task's name and due time, and mark it as not preset
function editTask(id) {
  const tasks = getTasks();
  const task = tasks.find(t => t.id === id);
  if (!task) return;

  // Prompt for new name; if Cancel is pressed, no change is made.
  const newName = prompt("Edit task name:", task.name);
  if (newName === null) return;

  const currentDueTime = new Date(task.dueTime).toLocaleTimeString([], {
    hour: '2-digit',
    minute:'2-digit',
    hour12: false
  });

  const newDueTime = prompt("Edit task due time (HH:MM):", currentDueTime);
  if (newDueTime === null) return;
  const today = new Date();
  const [hours, minutes] = newDueTime.split(':').map(Number);
  today.setHours(hours, minutes, 0, 0);

  // Update task properties
  task.name = newName;
  task.dueTime = today.toISOString();
  task.isPreset = false;
  saveTasks(tasks);
  renderTasks();
}

// Function to send Telegram message for overdue tasks
function sendTelegramMessage(allOverdueTasks, triggeringTaskId) {
  if (!allOverdueTasks || allOverdueTasks.length === 0) return;

  let raw = localStorage.getItem("telegramDidITakeIt");
  let botToken, chatId, toggle, chatName;
  if (raw) {
    const parsed = JSON.parse(raw);
    botToken = parsed.value1;
    chatId = parsed.value2;
    toggle = parsed.toggle;
    chatName = parsed.chatName || 'there';
  }

  // If persisted were empty, fall back to session creds
  if (!botToken || !chatId) {
    if (sessionTelegram.botToken && sessionTelegram.chatId) {
      botToken = sessionTelegram.botToken;
      chatId = sessionTelegram.chatId;
      toggle = sessionTelegram.toggle;
      chatName = loadChatName() || 'there';
    } else {
      console.warn("No Telegram credentials found (neither saved nor in session).");
      return;
    }
  }

  if (toggle !== "ON") {
    console.log("Telegram notifications are OFF in settings.");
    return;
  }

  // Update notification state for the triggering task only.
  // Done here (after credential/toggle checks) so the counter only
  // increments when a message will actually be sent.
  const now = Date.now();
  let state = getTaskNotificationState(triggeringTaskId);
  if (!state) {
    state = { taskId: triggeringTaskId, firstSent: now, lastSent: now, sendCount: 0 };
  }
  state.lastSent = now;
  state.sendCount = (state.sendCount || 0) + 1;
  saveTaskNotificationState(triggeringTaskId, state);

  // Build message showing all overdue tasks with their individual reminder counts
  const triggeringTask = allOverdueTasks.find(t => t.id === triggeringTaskId);
  const triggeringTaskState = getTaskNotificationState(triggeringTaskId);
  const triggeringReminderText = getReminderText(triggeringTaskState ? triggeringTaskState.sendCount : 1);
  
  let messageText;
  if (allOverdueTasks.length === 1) {
    const task = allOverdueTasks[0];
    const dueTimeStr = new Date(task.dueTime).toLocaleString([], {hour: '2-digit', minute:'2-digit', hour12: false});
    messageText = `Hi ${chatName}!, ${task.name} (Due: ${dueTimeStr})${triggeringReminderText}`;
  } else {
    const taskList = allOverdueTasks.map(t => {
      const dueTimeStr = new Date(t.dueTime).toLocaleString([], {hour: '2-digit', minute:'2-digit', hour12: false});
      const tState = getTaskNotificationState(t.id);
      const tReminderText = getReminderText(tState ? tState.sendCount : 0);
      return `- ${t.name} (Due: ${dueTimeStr})${tReminderText}`;
    }).join('\n');
    messageText = `Hi ${chatName}! You have ${allOverdueTasks.length} overdue tasks:\n${taskList}`;
  }

  const url = `https://api.telegram.org/bot${botToken}/sendMessage?chat_id=${chatId}&text=${encodeURIComponent(messageText)}`;

  fetch(url)
      .then(response => response.json())
      .then(data => {
        if (!data.ok) {
          console.error("Failed to send Telegram message. Description:", data.description);
          return;
        }
        // Start polling for DONE replies for this task
        const messageId = data.result.message_id;
        startTelegramPolling(triggeringTaskId, botToken, chatId, messageId);
      })
      .catch(error => {
        console.error("Error sending Telegram message (fetch failed):", error);
      });
}

// Start polling for DONE replies to a specific Telegram message
function startTelegramPolling(taskId, botToken, chatId, messageId) {
  // Don't start if already polling for this task
  if (telegramPollingState[taskId]) {
    return;
  }

  console.log(`Starting Telegram polling for task ${taskId}, message ${messageId}`);

  // Poll every 30 seconds
  const intervalId = setInterval(() => {
    pollTelegramForDone(taskId, botToken, chatId, messageId);
  }, 30000);

  telegramPollingState[taskId] = {
    messageId: messageId,
    intervalId: intervalId,
    lastUpdateId: 0
  };
}

// Poll Telegram for DONE replies
function pollTelegramForDone(taskId, botToken, chatId, messageId) {
  const url = `https://api.telegram.org/bot${botToken}/getUpdates?chat_id=${chatId}`;

  fetch(url)
    .then(response => response.json())
    .then(data => {
      if (!data.ok) {
        console.error("Failed to get Telegram updates:", data.description);
        return;
      }

      const updates = data.result;
      const pollingState = telegramPollingState[taskId];
      if (!pollingState) return;

      // Process new updates
      for (const update of updates) {
        if (update.update_id <= pollingState.lastUpdateId) continue;

        // Check if this is a reply to our message
        if (update.message && update.message.reply_to_message) {
          const replyToMsg = update.message.reply_to_message;
          if (replyToMsg.message_id === messageId) {
            const text = (update.message.text || "").trim().toLowerCase();
            if (["done", "okay", "ok", "ok!", "Yay!", "great", "great!", "thanks", "thanks!"].includes(text)) {
              // Mark task as complete
              console.log(`Received DONE for task ${taskId} from Telegram`);
              markTaskCompleteFromTelegram(taskId);
              stopTelegramPolling(taskId);
              break;
            }
          }
        }

        pollingState.lastUpdateId = update.update_id;
      }
    })
    .catch(error => {
      console.error("Error polling Telegram:", error);
    });
}

// Mark task complete from Telegram DONE command
function markTaskCompleteFromTelegram(taskId) {
  const tasks = getTasks();
  const task = tasks.find(t => t.id === taskId);
  if (task && !task.checked) {
    task.checked = true;
    task.alarmTriggered = false;
    saveTasks(tasks);
    renderTasks();

    // Stop title blinking if no more overdue
    const overdueTasks = tasks.filter(t => 
      isTaskActiveToday(t) && !t.checked && new Date(t.dueTime) <= new Date()
    );
    if (overdueTasks.length === 0 && titleBlinkInterval) {
      clearInterval(titleBlinkInterval);
      titleBlinkInterval = null;
      document.title = 'Did I take it?';
    }
  }
  // Clear notification state
  clearTaskNotificationState(taskId);
}

// Stop polling for a task (when completed or manually checked)
function stopTelegramPolling(taskId) {
  const state = telegramPollingState[taskId];
  if (state) {
    console.log(`Stopping Telegram polling for task ${taskId}`);
    clearInterval(state.intervalId);
    delete telegramPollingState[taskId];
  }
}

// Check for overdue tasks and trigger the alarm and Telegram message if needed
function checkOverdueTasks() {
  // console.log("checkOverdueTasks called at", new Date().toLocaleTimeString());
  const tasks = getTasks();
  const now = new Date();
  let shouldPlayAlarm = false;
  let tasksUpdated = false;
  const overdueTasks = [];
  let triggeringTaskId = null;

  // First pass: collect all overdue tasks and find which one should trigger notification
  tasks.forEach(task => {
    if (!isTaskActiveToday(task)) {
      return;
    }
    const taskDue = new Date(task.dueTime);
    const localTaskDue = new Date(taskDue.getFullYear(), taskDue.getMonth(), taskDue.getDate(), taskDue.getHours(), taskDue.getMinutes(), taskDue.getSeconds());

    if (!task.checked && localTaskDue <= now) {
      // console.log(`Task "${task.name}" is overdue.`);
      if (!task.alarmTriggered) {
        // console.log(`Alarm not yet triggered for "${task.name}". Triggering now.`);
        task.alarmTriggered = true;
        tasksUpdated = true;
      }
      overdueTasks.push(task);
      shouldPlayAlarm = true;
      
      // Check if this task should trigger a notification
      if (shouldSendTelegramNotification(task.id)) {
        triggeringTaskId = task.id;
      }
    }
  });

  // Send consolidated Telegram message if any task triggered it
  if (overdueTasks.length > 0 && triggeringTaskId) {
    sendTelegramMessage(overdueTasks, triggeringTaskId);
  }

  if (tasksUpdated) {
    saveTasks(tasks);
    renderTasks();
  }

  if (shouldPlayAlarm) {
    // Play the sound of the earliest-overdue task (falls back to the default).
    let primaryTask = null;
    overdueTasks.forEach(t => {
      if (!primaryTask || new Date(t.dueTime) < new Date(primaryTask.dueTime)) {
        primaryTask = t;
      }
    });
    playAlarmSound(resolveTaskSound(primaryTask));
    if (!titleBlinkInterval) {
      const mode = loadPageTitleMode();
      if (mode === 'marquee') {
        marqueeTittle();
      } else if (mode === 'blinkingTitle') {
        blinkingTitle();
      } else {
        // default just sets normal title
        document.title = 'Did I take it?';
      }
    }
  } else {
    // no overdue tasks — stop blinking/marquee
    if (titleBlinkInterval) {
      clearInterval(titleBlinkInterval);
      titleBlinkInterval = null;
    }
    document.title = `Did I take it?`;
  }
}

// Blinking title
function blinkingTitle() {
  let toggle = true;
  titleBlinkInterval = setInterval(() => {
    if (toggle) {
      document.title = "You have task to do!";
    } else {
      const tasks = getTasks();
      const overdue = tasks.filter(t =>
        isTaskActiveToday(t) && !t.checked && new Date(t.dueTime) <= new Date()
      );
      overdue.sort((a, b) => new Date(a.dueTime) - new Date(b.dueTime));
      const task = overdue[0];
      let name = task ? task.name : "You have task to do!";
      if (task && name.length > 13) {
        name = name.slice(0, 13) + "...";
      }
      document.title = task ? `⚠️ ${name} 🔴🟡🟢` : name;
    }
    toggle = !toggle;
  }, 1600);
}

// Marquee Title
function marqueeTittle() {
  const tasks = getTasks();
  const task = tasks.find((t) => !t.checked && t.alarmTriggered);
  // stop if no unchecked tasks
  if (!task || !task.name) {
    if (titleBlinkInterval) {
      clearInterval(titleBlinkInterval);
      titleBlinkInterval = null;
    }
    document.title = `Did I take it?`;
    return;
  }

  // stop existing interval before starting new one
  if (titleBlinkInterval) {
    clearInterval(titleBlinkInterval);
    titleBlinkInterval = null;
  }

  let title = task.name;
  let position = 0;

  titleBlinkInterval = setInterval(() => {
    document.title = title.substring(position) + " • " + title.substring(0, position);
    position = (position + 1) % title.length;
  }, 300);
}

// Day rollover: the only reset path. Rolls any task whose due date is before
// today to its next active day, unchecking it and clearing alarm/Telegram
// state. Idempotent by construction: a rolled task has dueDate >= today, so
// repeated calls (60s interval, load, focus, visibility return) are no-ops
// until a new day arrives or a stale task appears via the terminal bridge.
function checkDueTime() {
  const tasks = getTasks();
  let changed = false;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  tasks.forEach(task => {
    const taskDue = new Date(task.dueTime);
    const taskDueDate = new Date(taskDue.getFullYear(), taskDue.getMonth(), taskDue.getDate());

    // If the task's due date is before today, update it to next active day (preserving the time)
    if (taskDueDate < today) {
      const nextActiveDate = getNextActiveDate(task, today);
      let newDueTime = new Date(nextActiveDate.getFullYear(), nextActiveDate.getMonth(), nextActiveDate.getDate());
      newDueTime.setHours(taskDue.getHours(), taskDue.getMinutes(), taskDue.getSeconds(), taskDue.getMilliseconds());

      task.dueTime = newDueTime.toISOString();
      task.alarmTriggered = false;
      changed = true;
      task.checked = false;
      // Fresh day = fresh notification counter, so the first Telegram
      // message of the new day has no "(Reminder N)" suffix.
      clearTaskNotificationState(task.id);
      stopTelegramPolling(task.id);
    }
  });

  if (changed) {
    saveTasks(tasks);
    renderTasks();
  }
}

// Event listener for the preset drop-down
document.getElementById('preset-select').addEventListener('change', function(e) {
  const newPreset = e.target.value;
  let tasks = getTasks();

  // Remove all tasks that were added by a preset (identified by isPreset property)
  tasks = tasks.filter(task => !task.isPreset);

  // Only add preset tasks if a valid preset is selected (non-empty value)
  if (newPreset && presetTasks[newPreset]) {
    presetTasks[newPreset].forEach(item => {
      // Create a date for today with the preset task time
      const today = new Date();
      // Split time string "HH:MM" into hours and minutes
      const [hours, minutes] = item.time.split(':').map(Number);
      const dueTimeDate = new Date(today.getFullYear(), today.getMonth(), today.getDate(), hours, minutes, 0, 0);

      // Create the preset task and mark it with isPreset and presetType
      tasks.push({
        id: generateId(),
        name: item.name,
        dueTime: dueTimeDate.toISOString(),
        checked: false,
        alarmTriggered: false,
        isPreset: true,
        presetType: newPreset,
        sound: "default",
        activeDays: [0, 1, 2, 3, 4, 5, 6]
      });
    });
  }

  saveTasks(tasks);
  renderTasks();
});

// Handle task form submission (manual task addition)
document.getElementById('task-form').addEventListener('submit', function(e) {
  e.preventDefault();
  const name = document.getElementById('task-name').value;
  const timeInput = document.getElementById('due-time').value;
  const sound = document.getElementById('task-sound').value || 'default';
  const selectedDays = Array.from(document.querySelectorAll('.day-checkbox:checked')).map(cb => Number(cb.value));
  if (selectedDays.length === 0) {
    alert("Select at least one active day.");
    return;
  }
  const now = new Date();
  const [hours, minutes] = timeInput.split(':');
  now.setHours(hours, minutes, 0, 0);

  const newTask = {
    id: generateId(),
    name: name,
    dueTime: now.toISOString(),
    checked: false,
    alarmTriggered: false,
    isPreset: false,
    sound: sound,
    activeDays: selectedDays
  };

  const tasks = getTasks();
  tasks.push(newTask);
  saveTasks(tasks);
  renderTasks();
  e.target.reset();
  document.querySelectorAll('.day-checkbox').forEach(cb => {
    cb.checked = true;
  });
});

// Initial render of tasks on page load.
// Stale-date rollover and re-render happen once in the DOMContentLoaded
// handler above (rollOverStaleTasksOnLoad), so no checkDueTime() here.
// checkDueTime(); // redundant: already covered by DOMContentLoaded, focus,
//                  // visibility change, and the 60s interval
renderTasks();

// Select elements
const container = document.querySelector('.telegram-container');
const inputs = container.querySelectorAll('.inputs input');
const useButton = container.querySelector('.buttons .use');
const saveButton = container.querySelector('.buttons .save');
const toggleButton = container.querySelector('.buttons .off');
const clearButton = document.querySelector('.buttons .clear');

inputs[0].type = "password";
inputs[1].type = "password";

// Function to toggle use button
function updateUseButtonClasses() {
  if (useButton.textContent === "Use") {
    useButton.classList.add("addButton");
    useButton.classList.remove("editButton");
  } else {
    useButton.classList.add("editButton");
    useButton.classList.remove("addButton");
  }
}

// Function to update toggle button classes
function updateToggleButtonClasses() {
  if (toggleButton.textContent === "ON") {
    toggleButton.classList.add("addButton");
    toggleButton.classList.remove("deleteButton");
  } else {
    toggleButton.classList.add("deleteButton");
    toggleButton.classList.remove("addButton");
  }
}

// Function to update save button classes
function updateSaveButtonClasses() {
  if (saveButton.textContent === "Save") {
    saveButton.classList.add("addButton");
    saveButton.classList.remove("editButton");
  } else if (saveButton.textContent === "Update") {
    saveButton.classList.add("editButton");
    saveButton.classList.remove("addButton");
  }
}

// Function to load state from localStorage
function loadState() {
  const savedState = localStorage.getItem("telegramDidITakeIt");
  if (savedState) {
    const { value1, value2, toggle, chatName } = JSON.parse(savedState);
    inputs[0].value = value1 || '';
    inputs[1].value = value2 || '';
    inputs[2].value = chatName || '';
    toggleButton.textContent = toggle || "OFF";
    inputs[0].disabled = true;
    inputs[1].disabled = true;
    inputs[2].disabled = true;
    saveButton.textContent = "Update";

    // Hide chatName input if empty
    if (!chatName) {
      inputs[2].style.display = "none";
    } else {
      inputs[2].style.display = "block";
    }
  } else {
    toggleButton.textContent = "OFF";
    saveButton.textContent = "Save";
    inputs[0].disabled = false;
    inputs[1].disabled = false;
    inputs[2].disabled = false;
    inputs[2].value = '';
  }

  useButton.textContent = "Update";
  updateToggleButtonClasses();
  updateSaveButtonClasses();
  updateUseButtonClasses();
}

// Function to save state to localStorage
function saveState() {
  const value1 = inputs[0].value;
  const value2 = inputs[1].value;
  const toggle = toggleButton.textContent;
  const chatNameInput = document.querySelector('input[placeholder="Chat Name"]');
  const chatName = chatNameInput ? chatNameInput.value : '';
  localStorage.setItem("telegramDidITakeIt", JSON.stringify({ value1, value2, toggle, chatName }));
}

// Function to save state ON OFF to localStorage
function saveStateONOFF() {
  const savedState = localStorage.getItem("telegramDidITakeIt");
  let state = savedState ? JSON.parse(savedState) : {};
  state.toggle = toggleButton.textContent;
  localStorage.setItem("telegramDidITakeIt", JSON.stringify(state));
}

// Load initial state
loadState();

// Event listener for save/update button
saveButton.addEventListener('click', () => {
  if (saveButton.textContent === "Save") {
    const ok = confirm(
        "Storing your bot token & chat ID in localStorage could be insecure.\n" +
        "Press OK to proceed, or Cancel if you’d rather not save."
    );
    if (!ok) return;

    saveState();
    inputs[0].disabled = true;
    inputs[1].disabled = true;
    inputs[2].disabled = true;
    saveButton.textContent = "Update";
    inputs[0].type = "password";
    inputs[1].type = "password";
    inputs[2].type = "text";
  } else {
    inputs[0].disabled = false;
    inputs[1].disabled = false;
    inputs[2].style.display = "block";
    inputs[2].disabled = false;
    saveButton.textContent = "Save";
    inputs[0].type = "password";
    inputs[1].type = "password";
    inputs[2].type = "text";
  }

  updateSaveButtonClasses();
});

// “Use” button logic (session‑only, not persisted)
useButton.addEventListener('click', () => {
  const isUsing = useButton.textContent === "Use";

  if (isUsing) {
    sessionTelegram.botToken = inputs[0].value;
    sessionTelegram.chatId = inputs[1].value;
    sessionTelegram.toggle = toggleButton.textContent;

    inputs[0].disabled = true;
    inputs[1].disabled = true;
    inputs[2].disabled = true;
    useButton.textContent = "Update";
  } else {
    inputs[0].disabled = false;
    inputs[1].disabled = false;
    inputs[2].disabled = false;
    useButton.textContent = "Use";
  }

  updateToggleButtonClasses();
  updateUseButtonClasses();
});

// Event listener for toggle button
toggleButton.addEventListener('click', () => {
  toggleButton.textContent = toggleButton.textContent === "ON" ? "OFF" : "ON";
  updateToggleButtonClasses();
  saveStateONOFF();
});

clearButton.addEventListener('click', () => {
  localStorage.removeItem("telegramDidITakeIt");
  sessionTelegram = { botToken: null, chatId: null, toggle: "OFF" };
  loadState();
});

// Collapsible telegram container logic
const telegramContainer = document.getElementById('telegramContainer');
const telegramHideHandle = document.getElementById('telegramHideHandle');
const telegramShowButton = document.getElementById('telegramShowButton');
const popoverButton = telegramContainer.querySelector('.popoverButton');
const inputsDiv = telegramContainer.querySelector('.inputs');
const buttonsDiv = telegramContainer.querySelector('.buttons');

function toggleTelegramContainer() {
  telegramContainer.classList.toggle('collapsed');
  const isCollapsed = telegramContainer.classList.contains('collapsed');
  
  // Toggle visibility of content
  if (popoverButton) popoverButton.style.display = isCollapsed ? 'none' : 'block';
  if (inputsDiv) inputsDiv.style.display = isCollapsed ? 'none' : 'flex';
  if (buttonsDiv) buttonsDiv.style.display = isCollapsed ? 'none' : 'flex';
  if (telegramShowButton) telegramShowButton.style.display = isCollapsed ? 'block' : 'none';
  
  localStorage.setItem('telegramContainerCollapsed', JSON.stringify(isCollapsed));
}

function loadTelegramContainerState() {
  const savedState = localStorage.getItem('telegramContainerCollapsed');
  if (savedState) {
    const isCollapsed = JSON.parse(savedState);
    if (isCollapsed) {
      telegramContainer.classList.add('collapsed');
      if (popoverButton) popoverButton.style.display = 'none';
      if (inputsDiv) inputsDiv.style.display = 'none';
      if (buttonsDiv) buttonsDiv.style.display = 'none';
      if (telegramShowButton) telegramShowButton.style.display = 'block';
    } else {
      if (telegramShowButton) telegramShowButton.style.display = 'none';
    }
  } else {
    // Default state: expanded
    if (telegramShowButton) telegramShowButton.style.display = 'none';
  }
}

telegramHideHandle.addEventListener('click', toggleTelegramContainer);
telegramShowButton.addEventListener('click', toggleTelegramContainer);

// Load initial state
loadTelegramContainerState();

// Shared save-tasks dispatcher so TaskBridge + TaskBridgeTerminal don't clobber each other
// and Reset buttons don't stack wrappers.
const saveTasksBridgeListeners = [];
function patchSaveTasksOnce() {
  if (window.__saveTasksPatched) return;
  window.__saveTasksPatched = true;
  const origSaveTasks = window.saveTasks;
  window.saveTasks = (tasks) => {
    origSaveTasks(tasks);
    saveTasksBridgeListeners.forEach((listener) => {
      try { listener(); } catch (e) { console.warn('saveTasks bridge listener failed', e); }
    });
  };
}
function registerSaveTasksBridge(fn) {
  patchSaveTasksOnce();
  if (!saveTasksBridgeListeners.includes(fn)) {
    saveTasksBridgeListeners.push(fn);
  }
}

class TaskBridge {
  constructor() {
    this.serverPort = 3456; // Fixed port for communication
    this.isServerRunning = false;
    this.checkInterval = null;
    this.sendInterval = null;
    this.lastSentTasksJson = '';
    this.lastSendTime = 0;
    this.eventListenersAdded = false;
    this.reconnectDelay = 5000;
    this.startServer();
  }

  ensureReconnectLoop() {
    if (this.checkInterval) return;
    this.checkInterval = setInterval(() => {
      this.startServer();
    }, this.reconnectDelay);
  }

  clearReconnectLoop() {
    if (this.checkInterval) {
      clearInterval(this.checkInterval);
      this.checkInterval = null;
    }
  }

  handleDisconnect() {
    this.isServerRunning = false;
    dot.style.backgroundColor = vividSkyBlue;
    text.textContent = 'Reconnecting...';
    this.ensureReconnectLoop();
  }

  async startServer() {
    try {
      const response = await fetch(`http://localhost:${this.serverPort}/ping`, {
        // Add timeout and proper cleanup for fetch requests
        signal: AbortSignal.timeout(5000), // 5 second timeout
        cache: 'no-cache' // Prevent caching
      });
      if (response.ok) {
        this.clearReconnectLoop();
        const wasDisconnected = !this.isServerRunning;
        this.isServerRunning = true;
        this.startSendingTasks();
        console.log('Desktop buddy server detected!');
        dot.style.backgroundColor = greenPrimary;
        text.textContent = 'Connected';
        if (wasDisconnected) {
          // Force immediate sync on (re)connect
          this.sendTasks(true);
        }
        return;
      }
    } catch (error) {
      // Keep logging but ensure error objects don't accumulate
      console.log('Desktop buddy not running, will retry...');
    }

    this.isServerRunning = false;
    dot.style.backgroundColor = vividSkyBlue;
    text.textContent = 'Reconnecting...';

    // Always ensure retry loop is running when not connected
    this.ensureReconnectLoop();
  }

  async sendTasks(force = false) {
    if (!this.isServerRunning) return;

    const now = Date.now();
    const tasksJson = JSON.stringify(getTasks());

    // Avoid sending if data is identical and sent recently
    if (!force && tasksJson === this.lastSentTasksJson && now - this.lastSendTime < 5000) {
      return;
    }

    this.lastSentTasksJson = tasksJson;
    this.lastSendTime = now;

    try {
      await fetch(`http://localhost:${this.serverPort}/tasks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: tasksJson,
        // Add timeout to prevent hanging requests
        signal: AbortSignal.timeout(5000),
        cache: 'no-cache'
      });
    } catch (error) {
      console.log('Failed to send tasks to desktop buddy');
      // Was connected, now lost -> go back to retry loop instead of stuck "Disconnected"
      this.handleDisconnect();
    }
  }

  startSendingTasks() {
    // Send immediately when connected
    this.sendTasks(true);

    // CRITICAL FIX: Clear existing interval before creating new one
    if (this.sendInterval) {
      clearInterval(this.sendInterval);
      this.sendInterval = null;
    }

    // Periodic send for overdue checks
    this.sendInterval = setInterval(() => {
      this.sendTasks();
    }, 30000);

    // Shared save hook (no double-wrapping on Reset)
    if (!this._saveHook) {
      this._saveHook = () => { this.sendTasks(true); };
      registerSaveTasksBridge(this._saveHook);
    }

    // CRITICAL FIX: Only add event listeners once to prevent duplicates
    if (!this.eventListenersAdded) {
      // Detect tab focus (switching back to buddy): retry ping if offline, sync if online
      window.addEventListener('focus', () => {
        if (!this.isServerRunning) {
          this.startServer();
        } else {
          this.sendTasks(true);
        }
      });
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden && !this.isServerRunning) {
          this.startServer();
        }
      });

      this.eventListenersAdded = true;
    }
  }

  // Method to clean up intervals when needed
  destroy() {
    if (this.checkInterval) {
      clearInterval(this.checkInterval);
      this.checkInterval = null;
    }
    if (this.sendInterval) {
      clearInterval(this.sendInterval);
      this.sendInterval = null;
    }
    this.isServerRunning = false;
  }
}

// CRITICAL FIX: Ensure only one instance exists globally
let taskBridge = null;

// Initialize bridge on page load
document.addEventListener('DOMContentLoaded', () => {
  // Clean up any existing instance first
  if (taskBridge) {
    taskBridge.destroy();
  }
  taskBridge = new TaskBridge();
});

// Clean up when page is unloaded
window.addEventListener('beforeunload', () => {
  if (taskBridge) {
    taskBridge.destroy();
  }
});

let taskBridgeTerminal = null;

// Initialize bridge on page load
document.addEventListener('DOMContentLoaded', () => {
  // Clean up any existing instance first
  if (taskBridgeTerminal) {
    taskBridgeTerminal.destroy();
  }
  taskBridgeTerminal = new TaskBridgeTerminal();
});

// Clean up when page is unloaded
window.addEventListener('beforeunload', () => {
  if (taskBridgeTerminal) {
    taskBridgeTerminal.destroy();
  }
});

class TaskBridgeTerminal {
  constructor() {
    this.serverPort = 2137;
    this.isServerRunning = false;
    this.checkInterval = null;
    this.sendInterval = null;
    this.lastSentTasksJson = '';
    this.lastSendTime = 0;
    this.eventListenersAdded = false;
    this.reconnectDelay = 5000;
    this.startServer();
  }

  ensureReconnectLoop() {
    if (this.checkInterval) return;
    this.checkInterval = setInterval(() => {
      this.startServer();
    }, this.reconnectDelay);
  }

  clearReconnectLoop() {
    if (this.checkInterval) {
      clearInterval(this.checkInterval);
      this.checkInterval = null;
    }
  }

  handleDisconnect() {
    this.isServerRunning = false;
    dotTerminal.style.backgroundColor = vividSkyBlue;
    textTerminal.textContent = 'Reconnecting...';
    this.ensureReconnectLoop();
  }

  async startServer() {
    try {
      const response = await fetch(`http://localhost:${this.serverPort}/ping`, {
        signal: AbortSignal.timeout(5000),
        cache: 'no-cache'
      });
      if (response.ok) {
        this.clearReconnectLoop();
        const wasDisconnected = !this.isServerRunning;
        this.isServerRunning = true;
        this.startSendingTasks();
        console.log('Terminal buddy server detected!');
        dotTerminal.style.backgroundColor = greenPrimary;
        textTerminal.textContent = 'Connected';
        if (wasDisconnected) {
          this.sendTasks(true);
          // Also (re)connect SSE so terminal edits flow back
          connectToTerminalSSE();
        }
        return;
      }
    } catch (error) {
      console.log('Terminal buddy not running, will retry...');
    }

    this.isServerRunning = false;
    dotTerminal.style.backgroundColor = vividSkyBlue;
    textTerminal.textContent = 'Reconnecting...';

    this.ensureReconnectLoop();
  }

  async sendTasks(force = false) {
    if (!this.isServerRunning) return;

    if (isUpdatingFromSSE) {
      console.log('Skipping send - currently receiving SSE update');
      return;
    }

    const now = Date.now();
    const tasksJson = JSON.stringify(getTasks());

    if (!force && tasksJson === this.lastSentTasksJson && now - this.lastSendTime < 5000) {
      return;
    }

    this.lastSentTasksJson = tasksJson;
    this.lastSendTime = now;

    try {
      await fetch(`http://localhost:${this.serverPort}/tasks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: tasksJson,
        signal: AbortSignal.timeout(5000),
        cache: 'no-cache'
      });
    } catch (error) {
      console.log('Failed to send tasks to Terminal buddy');
      // Don't get stuck on "Disconnected" - keep retrying
      this.handleDisconnect();
    }
  }

  startSendingTasks() {
    this.sendTasks(true);

    if (this.sendInterval) {
      clearInterval(this.sendInterval);
      this.sendInterval = null;
    }

    this.sendInterval = setInterval(() => {
      this.sendTasks();
    }, 30000);

    if (!this._saveHook) {
      this._saveHook = () => {
        if (!isUpdatingFromSSE) {
          this.sendTasks(true);
        }
      };
      registerSaveTasksBridge(this._saveHook);
    }

    if (!this.eventListenersAdded) {
      window.addEventListener('focus', () => {
        if (!this.isServerRunning) {
          this.startServer();
        } else if (!isUpdatingFromSSE) {
          this.sendTasks(true);
        }
      });
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden && !this.isServerRunning) {
          this.startServer();
        }
      });

      this.eventListenersAdded = true;
    }
  }

  destroy() {
    if (this.checkInterval) {
      clearInterval(this.checkInterval);
      this.checkInterval = null;
    }
    if (this.sendInterval) {
      clearInterval(this.sendInterval);
      this.sendInterval = null;
    }
    this.isServerRunning = false;
  }
}

let terminalEventSource = null;

function connectToTerminalSSE() {
  if (terminalEventSource) {
    terminalEventSource.close();
    terminalEventSource = null;
  }

  try {
    terminalEventSource = new EventSource('http://localhost:2137/tasks/stream');

    terminalEventSource.onopen = () => {
      console.log('✓ SSE connection established with terminal');
      dotTerminal.style.backgroundColor = greenPrimary;
      textTerminal.textContent = 'Connected (SSE)';
    };

    terminalEventSource.onmessage = (event) => {
      try {
        const serverTasks = JSON.parse(event.data);
        if (serverTasks && serverTasks.length > 0) {
          const currentTasks = getTasks();

          if (JSON.stringify(currentTasks) !== JSON.stringify(serverTasks)) {
            console.log('✓ Received task update from terminal via SSE');

            isUpdatingFromSSE = true;

            saveTasks(serverTasks);
            renderTasks();
            checkOverdueTasks();

            setTimeout(() => {
              isUpdatingFromSSE = false;
            }, 100);
          }
        }
      } catch (error) {
        console.error('Failed to parse SSE message:', error);
      }
    };

    terminalEventSource.onerror = (error) => {
      console.log('SSE connection error, will retry...');
      dotTerminal.style.backgroundColor = vividSkyBlue;
      textTerminal.textContent = 'Reconnecting...';

      if (terminalEventSource) {
        terminalEventSource.close();
        terminalEventSource = null;
      }

      setTimeout(() => {
        connectToTerminalSSE();
      }, 5000);
    };

  } catch (error) {
    console.error('Failed to create SSE connection:', error);
    dotTerminal.style.backgroundColor = 'red';
    textTerminal.textContent = 'Disconnected';
  }
}

// Start SSE connection when page loads
document.addEventListener('DOMContentLoaded', () => {
  connectToTerminalSSE();
});

// Clean up when page is unloaded
window.addEventListener('beforeunload', () => {
  if (terminalEventSource) {
    terminalEventSource.close();
    terminalEventSource = null;
  }
});



// BONUS: Add periodic garbage collection hint for browsers that support it
if ('gc' in window) {
  setInterval(() => {
    if (typeof window.gc === 'function') {
      window.gc();
    }
  }, 300000); // Every 5 minutes
}

// --- Sound ON/OFF toggle ---
const soundButton = document.querySelector('#my-popover-settings .settings-button[data-tooltip="Volume ON"]');
const alarmElement = document.getElementById('alarm-sound');
const showSettingsButton  = document.querySelector('#show-settings-button');

// Load initial mute state
let isMuted = localStorage.getItem("soundMuted") === "true";
updateSoundButton();

soundButton.addEventListener('click', () => {
  isMuted = !isMuted;
  localStorage.setItem("soundMuted", isMuted);
  updateSoundButton();
});

function updateSoundButton() {
  const effectiveMute = isMuted || alarmElement.volume === 0;

  if (effectiveMute) {
    soundButton.textContent = "Sound OFF";
    soundButton.dataset.tooltip = "Volume OFF";
    soundButton.classList.add("deleteButton");
    showSettingsButton.classList.add("redCorner");
  } else {
    soundButton.textContent = "Sound ON";
    soundButton.classList.remove("deleteButton");
    showSettingsButton.classList.remove("redCorner");
    soundButton.dataset.tooltip = "Volume ON";
  }
}

// Override alarm play with mute check.
// soundKey is a RING_SOUNDS key; when omitted the settings default is used.
function playAlarmSound(soundKey) {
  if (isMuted) return;
  const alarmSound = document.getElementById('alarm-sound');
  if (!alarmSound) return;

  const wantedSrc = "sound/" + (soundKey || defaultRingSound()) + ".mp3";
  // Only reload when the source actually changes (avoids a restart glitch).
  if (!alarmSound.src.endsWith(wantedSrc)) {
    alarmSound.src = wantedSrc;
    alarmSound.load();
  }
  alarmSound.pause();
  alarmSound.currentTime = 0;
  alarmSound.play().catch(err => console.warn("Alarm playback prevented:", err));
}

// --- Reset Task Buddy button ---
const resetButton = document.querySelector('#my-popover-settings .settings-button[data-tooltip="Link to download Task Buddy on bottom right (i)"]');
resetButton.addEventListener('click', () => {
  if (taskBridge) {
    taskBridge.destroy();
    taskBridge = new TaskBridge();
    text.textContent = 'Reconnecting...';
    dot.style.backgroundColor = vividSkyBlue;
    console.log("Task Buddy connection reset.");
  }
});

// --- Reset Buddy Terminal button ---
const resetButtonTerminal = document.querySelector('#my-popover-settings .settings-button[data-tooltip="Buddy Terminal"]');
resetButtonTerminal.addEventListener('click', () => {
  console.log("Buddy Terminal reset.");
  if (taskBridgeTerminal) {
    taskBridgeTerminal.destroy();
    taskBridgeTerminal = new TaskBridgeTerminal();
    textTerminal.textContent = 'Reconnecting...';
    dotTerminal.style.backgroundColor = vividSkyBlue;
    console.log("Terminal Buddy connection reset.");
  }
  // SSE has its own retry loop - restart it too so terminal edits flow back
  connectToTerminalSSE();
});

// --- Ring sound selection ---
const ringSoundSelect = document.getElementById("ring-sound");

// Populate the settings dropdown from the shared catalog (no "default" entry here).
if (ringSoundSelect) {
  RING_SOUNDS.forEach(s => {
    const opt = document.createElement("option");
    opt.value = s.key;
    opt.textContent = s.label;
    ringSoundSelect.appendChild(opt);
  });

  // Load saved default ring sound from localStorage
  const savedRingSound = localStorage.getItem("ringSound");
  if (savedRingSound && RING_SOUNDS.some(s => s.key === savedRingSound)) {
    ringSoundSelect.value = savedRingSound;
    updateAlarmSource(savedRingSound);
  }
}

// Populate the per-task sound picker in the "Add task" form (with a Default entry).
const taskSoundSelect = document.getElementById("task-sound");
if (taskSoundSelect) {
  const defOpt = document.createElement("option");
  defOpt.value = "default";
  defOpt.textContent = `Default (${soundLabel(defaultRingSound())})`;
  taskSoundSelect.appendChild(defOpt);
  RING_SOUNDS.forEach(s => {
    const opt = document.createElement("option");
    opt.value = s.key;
    opt.textContent = s.label;
    taskSoundSelect.appendChild(opt);
  });
}

ringSoundSelect.addEventListener("change", () => {
  const selected = ringSoundSelect.value;
  localStorage.setItem("ringSound", selected);
  updateAlarmSource(selected);

  // Keep the "Default (...)" labels in sync with the new default sound.
  const defOpt = taskSoundSelect && taskSoundSelect.querySelector('option[value="default"]');
  if (defOpt) defOpt.textContent = `Default (${soundLabel(selected)})`;
  renderTasks();
});

function updateAlarmSource(type) {
  if (!alarmElement) return;
  alarmElement.src = "sound/" + type + ".mp3";
}

// --- Volume Control ---
const volumeControl = document.getElementById("volume-control");
const volumePercent = document.getElementById("volume-percent");

// Load saved volume or default to 1 (full)
let savedVolume = parseFloat(localStorage.getItem("alarmVolume"));
if (isNaN(savedVolume)) savedVolume = 1;

alarmElement.volume = savedVolume;
volumeControl.value = savedVolume;
volumePercent.textContent = Math.round(savedVolume * 100) + "%";

volumeControl.addEventListener("input", () => {
  const newVolume = parseFloat(volumeControl.value);
  alarmElement.volume = newVolume;
  localStorage.setItem("alarmVolume", newVolume);

  // Update percentage display
  volumePercent.textContent = Math.round(newVolume * 100) + "%";

  updateSoundButton(); // keep mute button synced
});

// --- Preview sound button ---
const playSoundButton = document.getElementById("play-sound");

playSoundButton.addEventListener("click", () => {
  if (isMuted) {
    console.log("Sound is muted, cannot preview.");
    return;
  }
  if (alarmElement) {
    // Preview always uses the global default sound from Settings.
    updateAlarmSource(defaultRingSound());
    alarmElement.pause();
    alarmElement.currentTime = 0;
    alarmElement.play().catch(err => console.warn("Playback prevented:", err));
  }
});

// --- Floating Stars Background ---
const STAR_COUNT = 42;
const DIRECTION_CHANGE_INTERVAL = 13000; // 13 seconds
const STAR_SPEED = 0.3; // Very slow speed

const directions = [
  { x: 0, y: -1 },   // up
  { x: 0, y: 1 },    // down
  { x: -1, y: 0 },   // left
  { x: 1, y: 0 },    // right
  { x: -0.7, y: -0.7 }, // up-left
  { x: 0.7, y: -0.7 },  // up-right
  { x: -0.7, y: 0.7 },  // down-left
  { x: 0.7, y: 0.7 }    // down-right
];

// --- Stars Toggle Functionality ---
const STARS_ENABLED_KEY = 'starsEnabled';

function loadStarsState() {
  const saved = localStorage.getItem(STARS_ENABLED_KEY);
  return saved !== null ? saved === 'true' : true; // Default to ON
}

function saveStarsState(enabled) {
  localStorage.setItem(STARS_ENABLED_KEY, enabled.toString());
}

function updateStarsToggleButton(button, enabled) {
  button.textContent = enabled ? 'ON' : 'OFF';
  if (enabled) {
    button.classList.add('addButton');
    button.classList.remove('deleteButton');
  } else {
    button.classList.add('deleteButton');
    button.classList.remove('addButton');
  }
}

function toggleStars(enabled) {
  const container = document.getElementById('stars-container');
  if (container) {
    container.style.display = enabled ? 'block' : 'none';
  }
  saveStarsState(enabled);
}

function createStars() {
  const container = document.getElementById('stars-container');
  if (!container) return;
  
  // Check if stars are enabled
  const enabled = loadStarsState();
  if (!enabled) {
    container.style.display = 'none';
    return;
  }
  
  const stars = [];
  
  for (let i = 0; i < STAR_COUNT; i++) {
    const star = document.createElement('div');
    star.className = 'star';
    
    // Random size
    const sizeClass = Math.random() < 0.33 ? 'small' : (Math.random() < 0.5 ? 'medium' : 'large');
    star.classList.add(sizeClass);
    
    // Random starting position
    const x = Math.random() * 100;
    const y = Math.random() * 100;
    star.style.left = x + '%';
    star.style.top = y + '%';
    
    // Store star data for animation
    const starData = {
      element: star,
      x: x,
      y: y,
      direction: directions[Math.floor(Math.random() * directions.length)],
      speed: STAR_SPEED + (Math.random() * 0.2) // Slight speed variation
    };
    
    stars.push(starData);
    container.appendChild(star);
  }
  
  // Animation loop
  function animateStars() {
    stars.forEach(star => {
      // Update position
      star.x += star.direction.x * star.speed * 0.1;
      star.y += star.direction.y * star.speed * 0.1;
      
      // Wrap around screen
      if (star.x < -2) star.x = 102;
      if (star.x > 102) star.x = -2;
      if (star.y < -2) star.y = 102;
      if (star.y > 102) star.y = -2;
      
      // Apply position
      star.element.style.left = star.x + '%';
      star.element.style.top = star.y + '%';
    });
    
    requestAnimationFrame(animateStars);
  }
  
  // Change directions every 13 seconds
  function changeDirections() {
    stars.forEach(star => {
      star.direction = directions[Math.floor(Math.random() * directions.length)];
    });
  }
  
  // Start animation
  animateStars();
  
  // Change directions periodically
  setInterval(changeDirections, DIRECTION_CHANGE_INTERVAL);
}

// Initialize stars when DOM is loaded
document.addEventListener('DOMContentLoaded', () => {
  // Initialize stars
  createStars();
  
  // Initialize stars toggle button
  const starsToggleBtn = document.getElementById('stars-toggle');
  if (starsToggleBtn) {
    const enabled = loadStarsState();
    updateStarsToggleButton(starsToggleBtn, enabled);
    
    starsToggleBtn.addEventListener('click', () => {
      const newEnabled = starsToggleBtn.textContent === 'OFF';
      updateStarsToggleButton(starsToggleBtn, newEnabled);
      toggleStars(newEnabled);
      
      // If turning on and stars weren't created yet, create them now
      if (newEnabled) {
        const container = document.getElementById('stars-container');
        if (container && container.children.length === 0) {
          createStars();
        } else if (container) {
          container.style.display = 'block';
        }
      }
    });
  }
});

// --- Star Quotes Feature ---
const STAR_QUOTES = [
  "You're doing great!",
  "Keep shining!",
  "Don't forget to hydrate!",
  "Take a deep breath",
  "Stay focused!",
  "You're a star!",
  "One step at a time",
  "Believe in yourself",
  "Progress, not perfection",
  "You've got this!",
  "Stay positive!",
  "Keep pushing forward",
  "Every moment counts",
  "You're amazing!",
  "Take breaks when needed",
  "Stay curious",
  "Dream big!",
  "Make it happen",
  "Trust the process",
  "Small wins matter"
];

const STAR_QUOTES_ENABLED_KEY = 'starQuotesEnabled';
const STAR_QUOTES_MIN_INTERVAL = 4000; // 4 seconds
const STAR_QUOTES_MAX_INTERVAL = 8000; // 8 seconds

let starQuotesInterval = null;
let currentQuoteBubble = null;
let currentQuoteStar = null;
let quoteAnimationFrame = null;

function loadStarQuotesState() {
  const saved = localStorage.getItem(STAR_QUOTES_ENABLED_KEY);
  return saved !== null ? saved === 'true' : true; // Default to ON
}

function saveStarQuotesState(enabled) {
  localStorage.setItem(STAR_QUOTES_ENABLED_KEY, enabled.toString());
}

function updateStarQuotesToggleButton(button, enabled) {
  button.textContent = enabled ? 'ON' : 'OFF';
  if (enabled) {
    button.classList.add('addButton');
    button.classList.remove('deleteButton');
  } else {
    button.classList.add('deleteButton');
    button.classList.remove('addButton');
  }
}

function getRandomQuote() {
  return STAR_QUOTES[Math.floor(Math.random() * STAR_QUOTES.length)];
}

function getRandomStar() {
  const container = document.getElementById('stars-container');
  if (!container || container.children.length === 0) return null;
  const stars = container.querySelectorAll('.star');
  return stars[Math.floor(Math.random() * stars.length)];
}

function updateQuotePosition() {
  if (!currentQuoteBubble || !currentQuoteStar) return;
  
  const rect = currentQuoteStar.getBoundingClientRect();
  currentQuoteBubble.style.left = (rect.left + rect.width / 2) + 'px';
  currentQuoteBubble.style.top = (rect.top - 25) + 'px';
  
  quoteAnimationFrame = requestAnimationFrame(updateQuotePosition);
}

function createBubbleExplosion(bubble) {
  const colors = ['#ff6b6b', '#feca57', '#48dbfb', '#ff9ff3', '#54a0ff', '#5f27cd', '#00d2d3', '#ff9f43'];
  const rect = bubble.getBoundingClientRect();
  const centerX = rect.left + rect.width / 2;
  const centerY = rect.top + rect.height / 2;
  const particleCount = 12;
  
  for (let i = 0; i < particleCount; i++) {
    const particle = document.createElement('div');
    particle.className = 'bubble-particle';
    
    const angle = (i / particleCount) * Math.PI * 2;
    const distance = 60 + Math.random() * 40;
    const tx = Math.cos(angle) * distance;
    const ty = Math.sin(angle) * distance;
    
    particle.style.left = centerX + 'px';
    particle.style.top = centerY + 'px';
    particle.style.setProperty('--tx', tx + 'px');
    particle.style.setProperty('--ty', ty + 'px');
    particle.style.backgroundColor = colors[Math.floor(Math.random() * colors.length)];
    particle.style.animationDelay = Math.random() * 0.1 + 's';
    
    document.body.appendChild(particle);
    
    setTimeout(() => particle.remove(), 600);
  }
}

function showQuoteBubble() {
  // Remove existing bubble
  if (currentQuoteBubble) {
    currentQuoteBubble.remove();
    currentQuoteBubble = null;
  }
  
  if (quoteAnimationFrame) {
    cancelAnimationFrame(quoteAnimationFrame);
    quoteAnimationFrame = null;
  }
  
  const star = getRandomStar();
  if (!star) return;
  
  const quote = getRandomQuote();
  
  // Create bubble element
  const bubble = document.createElement('div');
  bubble.className = 'star-quote-bubble';
  bubble.textContent = quote;
  
  // Store star reference
  currentQuoteStar = star;
  
  // Position bubble above the star
  const rect = star.getBoundingClientRect();
  bubble.style.left = (rect.left + rect.width / 2) + 'px';
  bubble.style.top = (rect.top - 25) + 'px';
  
  document.body.appendChild(bubble);
  currentQuoteBubble = bubble;
  
  // Start following the star
  quoteAnimationFrame = requestAnimationFrame(updateQuotePosition);
  
  // Click handler for explosion
  bubble.addEventListener('click', (e) => {
    e.stopPropagation();
    
    // Cancel the auto-remove timeout
    if (quoteAnimationFrame) {
      cancelAnimationFrame(quoteAnimationFrame);
      quoteAnimationFrame = null;
    }
    if (bubbleTimeout) {
      clearTimeout(bubbleTimeout);
      bubbleTimeout = null;
    }
    
    // Create explosion particles
    createBubbleExplosion(bubble);
    
    // Increment score
    incrementScore();
    
    // Remove bubble
    bubble.remove();
    currentQuoteBubble = null;
    currentQuoteStar = null;
  });
  
  let bubbleTimeout;
  
  // Remove after animation (5 seconds total)
  bubbleTimeout = setTimeout(() => {
    if (quoteAnimationFrame) {
      cancelAnimationFrame(quoteAnimationFrame);
      quoteAnimationFrame = null;
    }
    if (bubble && bubble.parentNode) {
      bubble.classList.add('fade-out');
      setTimeout(() => {
        if (bubble && bubble.parentNode) {
          bubble.remove();
        }
        if (currentQuoteBubble === bubble) {
          currentQuoteBubble = null;
          currentQuoteStar = null;
        }
      }, 500);
    }
  }, 4500);
}

function startStarQuotes() {
  if (starQuotesInterval) {
    clearTimeout(starQuotesInterval);
  }
  
  function scheduleNext() {
    const delay = Math.random() * (STAR_QUOTES_MAX_INTERVAL - STAR_QUOTES_MIN_INTERVAL) + STAR_QUOTES_MIN_INTERVAL;
    starQuotesInterval = setTimeout(() => {
      const enabled = loadStarQuotesState();
      const starsEnabled = loadStarsState();
      if (enabled && starsEnabled) {
        showQuoteBubble();
      }
      scheduleNext();
    }, delay);
  }
  
  scheduleNext();
}

function stopStarQuotes() {
  if (starQuotesInterval) {
    clearTimeout(starQuotesInterval);
    starQuotesInterval = null;
  }
  if (quoteAnimationFrame) {
    cancelAnimationFrame(quoteAnimationFrame);
    quoteAnimationFrame = null;
  }
  if (currentQuoteBubble) {
    currentQuoteBubble.remove();
    currentQuoteBubble = null;
  }
  currentQuoteStar = null;
}

// Initialize star quotes when DOM is loaded
document.addEventListener('DOMContentLoaded', () => {
  // Load and display saved score
  updateScoreDisplay();
  
  const starQuotesToggleBtn = document.getElementById('star-quotes-toggle');
  if (starQuotesToggleBtn) {
    const enabled = loadStarQuotesState();
    updateStarQuotesToggleButton(starQuotesToggleBtn, enabled);

    starQuotesToggleBtn.addEventListener('click', () => {
      const newEnabled = starQuotesToggleBtn.textContent === 'OFF';
      updateStarQuotesToggleButton(starQuotesToggleBtn, newEnabled);
      saveStarQuotesState(newEnabled);

      if (newEnabled) {
        startStarQuotes();
      } else {
        stopStarQuotes();
      }
    });
  }

  // Start the quotes if enabled and stars are enabled
  if (loadStarQuotesState() && loadStarsState()) {
    startStarQuotes();
  }

  // Initialize What's New popup
  initWhatsNewPopup();
});

// --- What's New Popup Functionality ---
// Update this date when you add new features/changes to show the popup again
const WHATS_NEW_VERSION_DATE = '2026-06-21';
const WHATS_NEW_STORAGE_KEY = 'whatsNewLastShown';
const WHATS_NEW_DONT_SHOW_KEY = 'whatsNewDontShow';

let currentSlide = 1;
const totalSlides = 7;

function initWhatsNewPopup() {
  const nextBtn = document.getElementById('whatsnew-next');
  const dontShowCheckbox = document.getElementById('whatsnew-dontshow');
  const dots = document.querySelectorAll('.slide-dots .dot');
  const popover = document.getElementById('my-popover-whatsnew');

  if (!nextBtn || !popover) return;

  // Restore checkbox state from localStorage
  if (dontShowCheckbox) {
    const dontShow = localStorage.getItem(WHATS_NEW_DONT_SHOW_KEY);
    dontShowCheckbox.checked = dontShow === 'true';
  }

  // Check if we should show the popup
  const shouldShow = checkShouldShowWhatsNew();
  if (shouldShow) {
    // Show popup after a short delay
    setTimeout(() => {
      popover.showPopover();
      // Save the date immediately when showing, so users who don't complete slides still get date updated
      localStorage.setItem(WHATS_NEW_STORAGE_KEY, WHATS_NEW_VERSION_DATE);
    }, 500);
  }

  // Next button click handler
  nextBtn.addEventListener('click', () => {
    if (currentSlide < totalSlides) {
      goToSlide(currentSlide + 1);
    } else {
      // On last slide, close and save preference
      closeWhatsNew();
    }
  });

  // Dot navigation
  dots.forEach(dot => {
    dot.addEventListener('click', () => {
      const slideNum = parseInt(dot.dataset.slide);
      goToSlide(slideNum);
    });
  });

  // Update button text on slide change
  updateNextButtonText();

  // Save "do not show again" preference immediately when checkbox changes
  if (dontShowCheckbox) {
    dontShowCheckbox.addEventListener('change', () => {
      if (dontShowCheckbox.checked) {
        localStorage.setItem(WHATS_NEW_DONT_SHOW_KEY, 'true');
      } else {
        localStorage.removeItem(WHATS_NEW_DONT_SHOW_KEY);
      }
    });
  }
}

function checkShouldShowWhatsNew() {
  const dontShow = localStorage.getItem(WHATS_NEW_DONT_SHOW_KEY);
  const lastShownDate = localStorage.getItem(WHATS_NEW_STORAGE_KEY);

  // If user checked "Don't show again", check if version date changed
  if (dontShow === 'true') {
    // If version date is different from last shown, show again
    if (lastShownDate !== WHATS_NEW_VERSION_DATE) {
      // Clear the don't show flag since there's new content
      localStorage.removeItem(WHATS_NEW_DONT_SHOW_KEY);
      return true;
    }
    return false;
  }

  // Always show if never shown or if version date changed
  return true;
}

function goToSlide(slideNum) {
  if (slideNum < 1 || slideNum > totalSlides) return;

  // Hide current slide
  const currentSlideEl = document.querySelector(`.whatsnew-slide[data-slide="${currentSlide}"]`);
  if (currentSlideEl) {
    currentSlideEl.classList.remove('active');
  }

  // Show new slide
  const newSlideEl = document.querySelector(`.whatsnew-slide[data-slide="${slideNum}"]`);
  if (newSlideEl) {
    newSlideEl.classList.add('active');
  }

  // Update dots
  document.querySelectorAll('.slide-dots .dot').forEach(dot => {
    dot.classList.remove('active');
    if (parseInt(dot.dataset.slide) === slideNum) {
      dot.classList.add('active');
    }
  });

  currentSlide = slideNum;
  updateNextButtonText();
}

function updateNextButtonText() {
  const nextBtn = document.getElementById('whatsnew-next');
  if (nextBtn) {
    nextBtn.textContent = currentSlide === totalSlides ? 'Finish' : 'Next';
  }
}

function closeWhatsNew() {
  const popover = document.getElementById('my-popover-whatsnew');
  const dontShowCheckbox = document.getElementById('whatsnew-dontshow');

  if (dontShowCheckbox && dontShowCheckbox.checked) {
    localStorage.setItem(WHATS_NEW_DONT_SHOW_KEY, 'true');
  } else {
    localStorage.removeItem(WHATS_NEW_DONT_SHOW_KEY);
  }

  // Save the date when popup was shown
  localStorage.setItem(WHATS_NEW_STORAGE_KEY, WHATS_NEW_VERSION_DATE);

  if (popover) {
    popover.hidePopover();
  }

  // Reset to first slide for next time
  setTimeout(() => {
    goToSlide(1);
  }, 300);
}

// Check connection
document.addEventListener('DOMContentLoaded', () => {
  console.log("Loaded");
  const toast  = document.getElementById('connectivity-toast');
  const iconEl = toast.querySelector('.connectivity-toast__icon');
  const textEl = toast.querySelector('.connectivity-toast__text');
  let hideTimer = null;

  function show(text, status) {
    console.log("TOAST:", text, status);

    toast.dataset.state = status;
    iconEl.textContent  = status === 'offline' ? '✕' : '✓';
    textEl.textContent  = text;

    toast.classList.add('show');

    if (hideTimer) clearTimeout(hideTimer);
    hideTimer = setTimeout(() => toast.classList.remove('show'), 3000);
  }

  window.addEventListener('offline', () => show("You are Offline...", "offline"));
  window.addEventListener('online',  () => show("Back Online!", "online"));

  window.testToast = (status = 'offline') =>
      show(status === 'offline' ? "You are Offline..." : "Back Online!", status);

});