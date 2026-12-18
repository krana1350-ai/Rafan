"use strict";

const TOKEN_KEY = "rafan-session-token";
const elements = {
  connection: document.querySelector("#connection"),
  login: document.querySelector("#login"),
  loginForm: document.querySelector("#login-form"),
  token: document.querySelector("#token"),
  loginError: document.querySelector("#login-error"),
  workspace: document.querySelector("#workspace"),
  notice: document.querySelector("#notice"),
  lockBanner: document.querySelector("#lock-banner"),
  helpline: document.querySelector("#helpline"),
  chat: document.querySelector("#chat"),
  chatForm: document.querySelector("#chat-form"),
  message: document.querySelector("#message"),
  send: document.querySelector("#send"),
  logout: document.querySelector("#logout"),
  reminders: document.querySelector("#reminders"),
  memories: document.querySelector("#memories"),
  notifications: document.querySelector("#notifications"),
  clearData: document.querySelector("#clear-data"),
};

let token = sessionStorage.getItem(TOKEN_KEY) || "";

function setNotice(text, isError = false) {
  elements.notice.textContent = text;
  elements.notice.classList.toggle("error", isError);
  elements.notice.hidden = !text;
}

function appendMessage(label, text, kind) {
  const article = document.createElement("article");
  article.className = `message ${kind}`;
  const heading = document.createElement("span");
  heading.className = "message-label";
  heading.textContent = label;
  const content = document.createElement("span");
  content.textContent = text;
  article.append(heading, content);
  elements.chat.append(article);
  elements.chat.scrollTop = elements.chat.scrollHeight;
}

async function api(path, options = {}) {
  const headers = new Headers(options.headers || {});
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (options.body) headers.set("Content-Type", "application/json");
  let response;
  try {
    response = await fetch(path, { ...options, headers });
  } catch {
    throw new Error("সার্ভারের সঙ্গে সংযোগ করা যাচ্ছে না।");
  }
  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error("সার্ভার থেকে ভুল উত্তর এসেছে।");
  }
  if (!response.ok) {
    const error = new Error(data.error || "অনুরোধটি সম্পন্ন হয়নি।");
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return data;
}

function showLocked(helpline = {}) {
  elements.lockBanner.hidden = false;
  elements.chatForm.hidden = true;
  elements.helpline.replaceChildren();
  for (const [label, value, scheme] of [
    ["ফোন", helpline.phone, "tel:"],
    ["ইমেইল", helpline.email, "mailto:"],
    ["সময়", helpline.hours, ""],
  ]) {
    if (!value) continue;
    const line = document.createElement("p");
    line.append(document.createTextNode(`${label}: `));
    if (scheme) {
      const link = document.createElement("a");
      link.href = scheme + encodeURIComponent(value);
      link.textContent = value;
      line.append(link);
    } else {
      line.append(document.createTextNode(value));
    }
    elements.helpline.append(line);
  }
  elements.connection.textContent = "অ্যাকাউন্ট বন্ধ";
  elements.connection.classList.add("offline");
}

function showLoginError(message) {
  elements.loginError.textContent = message;
  elements.loginError.hidden = !message;
}

function logout() {
  token = "";
  sessionStorage.removeItem(TOKEN_KEY);
  elements.workspace.hidden = true;
  elements.login.hidden = false;
  elements.logout.hidden = true;
  elements.loginForm.reset();
  elements.chat.replaceChildren();
  elements.lockBanner.hidden = true;
  elements.chatForm.hidden = false;
  elements.connection.textContent = "সাইন ইন করা হয়নি";
  elements.connection.classList.remove("offline");
}

function renderList(target, values, emptyText, renderItem) {
  target.replaceChildren();
  if (!values.length) {
    const empty = document.createElement("li");
    empty.className = "muted";
    empty.textContent = emptyText;
    target.append(empty);
    return;
  }
  for (const value of values) target.append(renderItem(value));
}

async function loadPanels() {
  const [reminderData, memoryData, notificationData] = await Promise.all([
    api("/api/reminders"),
    api("/api/memories"),
    api("/api/notifications"),
  ]);
  renderList(elements.reminders, reminderData.reminders, "কোনো আসন্ন রিমাইন্ডার নেই।", (reminder) => {
    const item = document.createElement("li");
    item.textContent = reminder.text;
    const due = document.createElement("span");
    due.className = "item-meta";
    due.textContent = new Date(reminder.due).toLocaleString("bn-BD");
    item.append(due);
    return item;
  });
  renderList(elements.memories, memoryData.memories, "এখনো কোনো স্মৃতি সংরক্ষিত নেই।", (memory) => {
    const item = document.createElement("li");
    item.append(document.createTextNode(memory.text));
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "delete-memory";
    remove.textContent = "মুছুন";
    remove.addEventListener("click", async () => {
      remove.disabled = true;
      try {
        await api(`/api/memories/${encodeURIComponent(memory.id)}`, { method: "DELETE" });
        await loadMemories();
      } catch (error) {
        setNotice(error.message, true);
        remove.disabled = false;
      }
    });
    item.append(remove);
    return item;
  });
  renderList(elements.notifications, notificationData.notifications, "নতুন নোটিফিকেশন নেই।", (notice) => {
    const item = document.createElement("li");
    item.textContent = notice.text;
    return item;
  });
}

async function loadMemories() {
  const data = await api("/api/memories");
  renderList(elements.memories, data.memories, "এখনো কোনো স্মৃতি সংরক্ষিত নেই।", (memory) => {
    const item = document.createElement("li");
    item.append(document.createTextNode(memory.text));
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "delete-memory";
    remove.textContent = "মুছুন";
    remove.addEventListener("click", async () => {
      remove.disabled = true;
      try {
        await api(`/api/memories/${encodeURIComponent(memory.id)}`, { method: "DELETE" });
        await loadMemories();
      } catch (error) {
        setNotice(error.message, true);
        remove.disabled = false;
      }
    });
    item.append(remove);
    return item;
  });
}

async function signIn(candidate) {
  token = candidate;
  let status;
  try {
    status = await api("/api/status");
  } catch (error) {
    token = "";
    sessionStorage.removeItem(TOKEN_KEY);
    showLoginError(error.status === 401 ? "টোকেনটি সঠিক নয়।" : error.message);
    return;
  }
  sessionStorage.setItem(TOKEN_KEY, token);
  elements.login.hidden = true;
  elements.workspace.hidden = false;
  elements.logout.hidden = false;
  showLoginError("");
  if (status.locked) {
    showLocked(status.helpline);
    return;
  }
  elements.connection.textContent = "সংযুক্ত";
  elements.connection.classList.remove("offline");
  try {
    await loadPanels();
  } catch (error) {
    setNotice(error.message, true);
  }
}

elements.loginForm.addEventListener("submit", (event) => {
  event.preventDefault();
  showLoginError("");
  signIn(elements.token.value.trim());
});

elements.chatForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const message = elements.message.value.trim();
  if (!message) return;
  elements.send.disabled = true;
  appendMessage("আপনি", message, "user");
  elements.message.value = "";
  setNotice("");
  try {
    const data = await api("/api/chat", { method: "POST", body: JSON.stringify({ message }) });
    appendMessage("Rafan", data.reply, "assistant");
    await loadPanels();
  } catch (error) {
    if (error.status === 423) showLocked(error.data.helpline);
    setNotice(error.message, true);
  } finally {
    elements.send.disabled = false;
  }
});

elements.logout.addEventListener("click", logout);
elements.clearData.addEventListener("click", async () => {
  if (!window.confirm("আপনার সব স্মৃতি, রিমাইন্ডার ও নোটিফিকেশন স্থায়ীভাবে মুছে যাবে। চালিয়ে যাবেন?")) return;
  elements.clearData.disabled = true;
  try {
    await api("/api/all", { method: "DELETE" });
    elements.chat.replaceChildren();
    await loadPanels();
    setNotice("আপনার সংরক্ষিত ডেটা মুছে ফেলা হয়েছে।");
  } catch (error) {
    setNotice(error.message, true);
  } finally {
    elements.clearData.disabled = false;
  }
});

async function checkHealth() {
  try {
    const response = await fetch("/health");
    if (!response.ok) throw new Error();
    elements.connection.textContent = "সার্ভার সচল";
  } catch {
    elements.connection.textContent = "সার্ভারে সংযোগ নেই";
    elements.connection.classList.add("offline");
  }
}

checkHealth();
if (token) signIn(token);
