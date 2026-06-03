/* =========================================================
   app.js — OllamaChat  |  Talks to Ollama's local REST API
   ========================================================= */

const OLLAMA_BASE = 'http://localhost:11434';

// ── DOM refs ──────────────────────────────────────────────
const modelSelect       = document.getElementById('model-select');
const historyList       = document.getElementById('history-list');
const messagesContainer = document.getElementById('messages-container');
const welcomeScreen     = document.getElementById('welcome-screen');
const chatTitle         = document.getElementById('chat-title');
const userInput         = document.getElementById('user-input');
const sendBtn           = document.getElementById('send-btn');
const newChatBtn        = document.getElementById('new-chat-btn');
const clearChatBtn      = document.getElementById('clear-chat-btn');
const toggleSidebarBtn  = document.getElementById('toggle-sidebar-btn');
const sidebar           = document.getElementById('sidebar');
const statusDot         = document.getElementById('status-dot');
const statusText        = document.getElementById('status-text');
const charCount         = document.getElementById('char-count');
const suggestionChips   = document.getElementById('suggestion-chips');

// Mode selector pills
const modePillChat  = document.getElementById('mode-chat');
const modePillImage = document.getElementById('mode-image');
const inputWrapper  = document.getElementById('input-wrapper');

// ── State ─────────────────────────────────────────────────
let conversations = JSON.parse(localStorage.getItem('ollama_conversations') || '[]');
let activeConvId  = null;
let isStreaming   = false;
let abortController = null;
let isImageMode   = false;


// ── Utilities ─────────────────────────────────────────────
const uid   = () => Math.random().toString(36).slice(2, 10);
const now   = () => new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

function escapeHtml(str) {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// Very lightweight Markdown → HTML renderer
function renderMarkdown(text) {
  let html = escapeHtml(text);

  // Code blocks
  html = html.replace(/```(\w*)\n?([\s\S]*?)```/g, (_, lang, code) =>
    `<pre><code class="lang-${lang}">${code.trim()}</code></pre>`
  );

  // Inline code
  html = html.replace(/`([^`]+)`/g, '<code>$1</code>');

  // Bold / italic
  html = html.replace(/\*\*\*(.+?)\*\*\*/g, '<strong><em>$1</em></strong>');
  html = html.replace(/\*\*(.+?)\*\*/g,     '<strong>$1</strong>');
  html = html.replace(/\*(.+?)\*/g,         '<em>$1</em>');
  html = html.replace(/_(.+?)_/g,           '<em>$1</em>');

  // Headings
  html = html.replace(/^### (.+)$/gm, '<h3>$1</h3>');
  html = html.replace(/^## (.+)$/gm,  '<h2>$1</h2>');
  html = html.replace(/^# (.+)$/gm,   '<h1>$1</h1>');

  // Blockquote
  html = html.replace(/^&gt; (.+)$/gm, '<blockquote>$1</blockquote>');

  // HR
  html = html.replace(/^---$/gm, '<hr>');

  // Unordered list
  html = html.replace(/^[\*\-] (.+)$/gm, '<li>$1</li>');
  html = html.replace(/(<li>.*<\/li>(\n|$))+/g, m => `<ul>${m}</ul>`);

  // Ordered list
  html = html.replace(/^\d+\. (.+)$/gm, '<li>$1</li>');

  // Links
  html = html.replace(/\[([^\]]+)\]\(([^)]+)\)/g,
    '<a href="$2" target="_blank" rel="noopener">$1</a>');

  // Paragraphs (double newline)
  html = html
    .split(/\n{2,}/)
    .map(block => {
      if (/^<(h[123]|ul|ol|li|pre|blockquote|hr)/.test(block.trim())) return block;
      return `<p>${block.replace(/\n/g, '<br>')}</p>`;
    })
    .join('\n');

  return html;
}

// ── Ollama status check ────────────────────────────────────
async function checkOllamaStatus() {
  try {
    const r = await fetch(`${OLLAMA_BASE}/api/tags`, { signal: AbortSignal.timeout(3000) });
    if (r.ok) {
      statusDot.className  = 'status-dot online';
      statusText.textContent = 'Ollama running';
    } else { throw new Error(); }
  } catch {
    statusDot.className  = 'status-dot offline';
    statusText.textContent = 'Ollama offline';
  }
}

// ── Conversation management ────────────────────────────────
function saveConversations() {
  localStorage.setItem('ollama_conversations', JSON.stringify(conversations));
}

function getActiveConv() {
  return conversations.find(c => c.id === activeConvId) || null;
}

function createNewConversation() {
  const conv = {
    id:       uid(),
    title:    'New Conversation',
    model:    modelSelect.value,
    messages: [],
    createdAt: Date.now(),
  };
  conversations.unshift(conv);
  saveConversations();
  return conv;
}

function setActiveConversation(convId) {
  activeConvId = convId;
  renderHistory();
  renderMessages();
}

function updateConvTitle(conv, firstUserMsg) {
  // Use first 45 chars of user message as title
  conv.title = firstUserMsg.length > 45
    ? firstUserMsg.slice(0, 45) + '…'
    : firstUserMsg;
  chatTitle.textContent = conv.title;
  saveConversations();
  renderHistory();
}

// ── History rendering ─────────────────────────────────────
function renderHistory() {
  historyList.innerHTML = '';
  if (conversations.length === 0) {
    historyList.innerHTML = '<li class="history-empty">No conversations yet</li>';
    return;
  }
  conversations.forEach(conv => {
    const li = document.createElement('li');
    li.className = 'history-item' + (conv.id === activeConvId ? ' active' : '');
    li.textContent = conv.title;
    li.addEventListener('click', () => {
      modelSelect.value = conv.model || modelSelect.value;
      setActiveConversation(conv.id);
    });
    historyList.appendChild(li);
  });
}

// ── Message rendering ─────────────────────────────────────
function renderMessages() {
  const conv = getActiveConv();
  // Clear everything except welcome screen
  Array.from(messagesContainer.children).forEach(el => {
    if (el !== welcomeScreen) el.remove();
  });

  if (!conv || conv.messages.length === 0) {
    welcomeScreen.style.display = 'flex';
    chatTitle.textContent = conv ? conv.title : 'New Conversation';
    return;
  }

  welcomeScreen.style.display = 'none';
  chatTitle.textContent = conv.title;

  conv.messages.forEach(msg => {
    appendMessageBubble(msg.role, msg.content, msg.time, false, msg.isImage, msg.imageData);
  });

  scrollToBottom(false);
}

function appendMessageBubble(role, content, time = now(), animate = true, isImage = false, imageData = null) {
  welcomeScreen.style.display = 'none';

  const wrapper = document.createElement('div');
  wrapper.className = `message ${role}`;
  if (!animate) wrapper.style.animation = 'none';

  const avatarText = role === 'user' ? 'You' : 'AI';
  
  let bubbleContent;
  if (isImage && imageData) {
    bubbleContent = `
      <div class="generated-image-container">
        <img src="${imageData}" class="generated-image" alt="${escapeHtml(content)}" />
        <div class="image-actions-overlay">
          <button class="image-action-btn download-image-btn">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>
            </svg>
            Download
          </button>
        </div>
      </div>
      <p style="margin-top: 8px; font-size: 13.5px; color: var(--text-secondary); font-style: italic; line-height: 1.4;">Prompt: "${escapeHtml(content)}"</p>
    `;
  } else {
    bubbleContent = role === 'assistant'
      ? renderMarkdown(content)
      : `<p>${escapeHtml(content)}</p>`;
  }

  wrapper.innerHTML = `
    <div class="avatar">${avatarText}</div>
    <div class="message-body">
      <div class="bubble">${bubbleContent}</div>
      <div class="message-meta">
        <span class="meta-time">${time}</span>
        ${!isImage ? `
        <button class="copy-btn" title="Copy">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
          Copy
        </button>
        ` : ''}
      </div>
    </div>`;

  if (!isImage) {
    // Copy button handler
    wrapper.querySelector('.copy-btn').addEventListener('click', () => {
      navigator.clipboard.writeText(content).then(() => {
        const btn = wrapper.querySelector('.copy-btn');
        btn.textContent = '✓ Copied!';
        setTimeout(() => {
          btn.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg> Copy`;
        }, 1500);
      });
    });
  } else {
    // Download button handler
    wrapper.querySelector('.download-image-btn').addEventListener('click', () => {
      const link = document.createElement('a');
      link.href = imageData;
      const safeName = content.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 30);
      link.download = `stability_${safeName || 'image'}.webp`;
      link.click();
    });
  }

  messagesContainer.appendChild(wrapper);
  return wrapper;
}

function showTypingIndicator() {
  const el = document.createElement('div');
  el.className = 'message assistant';
  el.id = 'typing-indicator';
  el.innerHTML = `
    <div class="avatar">AI</div>
    <div class="message-body">
      <div class="bubble">
        <div class="typing-indicator">
          <div class="typing-dot"></div>
          <div class="typing-dot"></div>
          <div class="typing-dot"></div>
        </div>
      </div>
    </div>`;
  messagesContainer.appendChild(el);
  scrollToBottom();
  return el;
}

function removeTypingIndicator() {
  document.getElementById('typing-indicator')?.remove();
}

function showError(msg) {
  removeTypingIndicator();
  const el = document.createElement('div');
  el.className = 'error-bubble';
  el.innerHTML = `⚠️ ${escapeHtml(msg)}`;
  messagesContainer.appendChild(el);
  scrollToBottom();
}

function scrollToBottom(smooth = true) {
  messagesContainer.scrollTo({
    top: messagesContainer.scrollHeight,
    behavior: smooth ? 'smooth' : 'auto',
  });
}

// ── Streaming response from Ollama ─────────────────────────
async function streamOllamaResponse(conv) {
  abortController = new AbortController();
  isStreaming = true;
  setSendState(true);

  const typingEl = showTypingIndicator();

  // Build messages array
  const apiMessages = [];
  conv.messages.forEach(m => apiMessages.push({ role: m.role, content: m.content }));

  let assistantText = '';
  let bubbleEl      = null;
  const msgTime     = now();

  try {
    const response = await fetch(`${OLLAMA_BASE}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: abortController.signal,
      body: JSON.stringify({
        model:    conv.model,
        messages: apiMessages,
        stream:   true,
      }),
    });

    if (!response.ok) {
      const err = await response.text();
      throw new Error(`Ollama error ${response.status}: ${err}`);
    }

    // Remove typing indicator; create real bubble
    removeTypingIndicator();
    bubbleEl = appendMessageBubble('assistant', '', msgTime);
    const bubbleContent = bubbleEl.querySelector('.bubble');

    const reader  = response.body.getReader();
    const decoder = new TextDecoder();

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      const chunk = decoder.decode(value, { stream: true });
      for (const line of chunk.split('\n')) {
        if (!line.trim()) continue;
        try {
          const data = JSON.parse(line);
          if (data.message?.content) {
            assistantText += data.message.content;
            // Live-update the bubble
            bubbleContent.innerHTML = renderMarkdown(assistantText);
            scrollToBottom();
          }
          if (data.done) break;
        } catch { /* partial JSON, skip */ }
      }
    }

    // Save to conversation
    conv.messages.push({ role: 'assistant', content: assistantText, time: msgTime });
    saveConversations();

  } catch (err) {
    if (err.name === 'AbortError') {
      // User stopped — save whatever we have
      if (assistantText) {
        conv.messages.push({ role: 'assistant', content: assistantText + ' _(stopped)_', time: msgTime });
        saveConversations();
      }
    } else {
      removeTypingIndicator();
      showError(err.message || 'Failed to connect to Ollama. Is it running?');
    }
  } finally {
    isStreaming = false;
    abortController = null;
    setSendState(false);
  }
}

// ── Stability AI Image Generation ──────────────────────────
const blobToBase64 = blob => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onloadend = () => resolve(reader.result);
  reader.onerror = reject;
  reader.readAsDataURL(blob);
});

async function generateStabilityImage(conv, prompt) {
  isStreaming = true;
  setSendState(true);
  const typingEl = showTypingIndicator();

  try {
    const response = await fetch('/api/generate-image', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ prompt })
    });

    removeTypingIndicator();

    if (!response.ok) {
      const errText = await response.text();
      let errMsg = `Error ${response.status}`;
      try {
        const errJson = JSON.parse(errText);
        if (errJson.error) {
          errMsg = errJson.error;
        }
      } catch {
        errMsg = errText.slice(0, 150);
      }
      throw new Error(errMsg);
    }

    const blob = await response.blob();
    const base64data = await blobToBase64(blob);

    const msgTime = now();
    // Save image to active conversation history
    conv.messages.push({
      role: 'assistant',
      content: prompt,
      time: msgTime,
      isImage: true,
      imageData: base64data
    });
    saveConversations();

    // Display image bubble
    appendMessageBubble('assistant', prompt, msgTime, true, true, base64data);
    scrollToBottom();

  } catch (err) {
    showError(err.message || "Failed to generate image.");
  } finally {
    isStreaming = false;
    setSendState(false);
  }
}

// ── Send message ───────────────────────────────────────────
async function sendMessage(text) {
  text = text.trim();
  if (!text || isStreaming) return;

  // Ensure a conversation exists
  if (!activeConvId) {
    const conv = createNewConversation();
    activeConvId = conv.id;
  }

  const conv = getActiveConv();
  conv.model  = modelSelect.value;

  const msgTime = now();

  // Detect Stability AI trigger (Image Mode or /image command)
  const useStability = isImageMode || text.startsWith('/image ');
  let promptText = text;
  if (text.startsWith('/image ')) {
    promptText = text.substring(7).trim();
  }

  // Update title on first message
  if (conv.messages.length === 0) {
    updateConvTitle(conv, text);
  }

  // Add user message to state & UI
  conv.messages.push({ role: 'user', content: text, time: msgTime });
  saveConversations();

  welcomeScreen.style.display = 'none';
  appendMessageBubble('user', text, msgTime);
  scrollToBottom();

  // Clear input
  userInput.value = '';
  autoResizeInput();

  if (useStability) {
    await generateStabilityImage(conv, promptText);
  } else {
    // Stream AI reply
    await streamOllamaResponse(conv);
  }
}

// ── UI helpers ─────────────────────────────────────────────
function setSendState(streaming) {
  if (streaming) {
    sendBtn.innerHTML = `
      <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
        <rect x="6" y="6" width="12" height="12" rx="2"/>
      </svg>`;
    sendBtn.title    = 'Stop generating';
    sendBtn.disabled = false;
    sendBtn.onclick  = stopStreaming;
  } else {
    sendBtn.innerHTML = `
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
        <line x1="22" y1="2" x2="11" y2="13"/>
        <polygon points="22 2 15 22 11 13 2 9 22 2"/>
      </svg>`;
    sendBtn.title   = 'Send message';
    sendBtn.onclick = null;
    updateSendBtnState();
  }
}

function stopStreaming() {
  abortController?.abort();
}

function updateSendBtnState() {
  sendBtn.disabled = userInput.value.trim().length === 0 || isStreaming;
}

function autoResizeInput() {
  userInput.style.height = 'auto';
  userInput.style.height = clamp(userInput.scrollHeight, 24, 180) + 'px';
  const len = userInput.value.length;
  charCount.textContent = len > 0 ? `${len} chars` : '';
}

// ── Event listeners ───────────────────────────────────────
userInput.addEventListener('input', () => {
  autoResizeInput();
  updateSendBtnState();
});

userInput.addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    if (!sendBtn.disabled) sendMessage(userInput.value);
  }
});

sendBtn.addEventListener('click', () => {
  if (!isStreaming) sendMessage(userInput.value);
});

newChatBtn.addEventListener('click', () => {
  const conv = createNewConversation();
  setActiveConversation(conv.id);
});

clearChatBtn.addEventListener('click', () => {
  const conv = getActiveConv();
  if (!conv) return;
  if (!confirm('Clear this conversation?')) return;
  conv.messages = [];
  conv.title    = 'New Conversation';
  saveConversations();
  renderMessages();
  renderHistory();
});

toggleSidebarBtn.addEventListener('click', () => {
  sidebar.classList.toggle('collapsed');
});

// Mode pill selector (Gemini-style)
[modePillChat, modePillImage].forEach(pill => {
  pill.addEventListener('click', () => {
    const mode = pill.dataset.mode;
    isImageMode = (mode === 'image');

    // Update pill active states
    modePillChat.classList.toggle('active', !isImageMode);
    modePillImage.classList.toggle('active', isImageMode);

    // Update wrapper styling
    if (isImageMode) {
      inputWrapper.classList.add('image-mode');
      userInput.placeholder = 'Describe the image you want to generate…';
    } else {
      inputWrapper.classList.remove('image-mode');
      userInput.placeholder = 'Message your AI\u2026 (Enter to send, Shift+Enter for new line)';
    }
    userInput.focus();
  });
});

// Suggestion chips
suggestionChips.addEventListener('click', e => {
  const chip = e.target.closest('.chip');
  if (!chip) return;
  const prompt = chip.dataset.prompt;
  userInput.value = prompt;
  autoResizeInput();
  updateSendBtnState();
  sendMessage(prompt);
});

// ── Init ──────────────────────────────────────────────────
(async function init() {
  // Restore or create first conversation
  if (conversations.length > 0) {
    activeConvId = conversations[0].id;
  } else {
    const conv = createNewConversation();
    activeConvId = conv.id;
  }

  renderHistory();
  renderMessages();
  await checkOllamaStatus();

  // Re-check every 30s
  setInterval(checkOllamaStatus, 30_000);
})();
