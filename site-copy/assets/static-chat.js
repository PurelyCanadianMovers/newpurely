(function () {
  "use strict";

  if (window.__pcmStaticChatInitialized) return;
  window.__pcmStaticChatInitialized = true;

  var assistantMessage = "Hi! I can help with questions about moving, pricing, packing, destinations, or almost anything else. Ask me a question and we can talk it through together.";
  var messages = [{ role: "assistant", content: assistantMessage }];
  var isOpen = false;
  var isPending = false;
  var panel;
  var launcher;
  var launcherInitialState;
  var messagesEl;
  var input;
  var send;
  var mobilePlacementFrame = 0;
  var collisionMedia = window.matchMedia("(max-width: 640px)");

  function icon(name, size) {
    var svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("fill", "none");
    svg.setAttribute("height", String(size));
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", String(size));
    var paths = name === "close" ? ["M18 6 6 18", "m6 6 12 12"] : name === "send" ? ["m22 2-7 20-4-9-9-4Z", "M22 2 11 13"] : name === "user" ? ["M20 21a8 8 0 0 0-16 0", "M12 13a4 4 0 1 0 0-8 4 4 0 0 0 0 8"] : ["M7.9 20A9 9 0 1 0 4 16.1L2 22Z"];
    paths.forEach(function (d) { var path = document.createElementNS("http://www.w3.org/2000/svg", "path"); path.setAttribute("d", d); svg.appendChild(path); });
    return svg;
  }

  function appendRichText(parent, text) {
    var pattern = /\[([^\]]+)\]\(([^)]+)\)/g;
    var cursor = 0;
    var match;
    while ((match = pattern.exec(text))) {
      if (match.index > cursor) parent.appendChild(document.createTextNode(text.slice(cursor, match.index)));
      var link = document.createElement("a");
      link.href = match[2];
      link.textContent = match[1];
      parent.appendChild(link);
      cursor = pattern.lastIndex;
    }
    if (cursor < text.length) parent.appendChild(document.createTextNode(text.slice(cursor)));
  }

  function renderMessages() {
    messagesEl.textContent = "";
    messages.forEach(function (message) {
      var row = document.createElement("div");
      row.className = "pcm-static-chat-message" + (message.role === "user" ? " is-user" : "");
      var avatar = document.createElement("div");
      avatar.className = "pcm-static-chat-message-avatar";
      avatar.appendChild(icon(message.role === "user" ? "user" : "chat", 14));
      var bubble = document.createElement("div");
      bubble.className = "pcm-static-chat-bubble";
      appendRichText(bubble, message.content);
      row.appendChild(avatar);
      row.appendChild(bubble);
      messagesEl.appendChild(row);
    });
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  function setOpen(next) {
    isOpen = next;
    panel.hidden = !isOpen;
    launcher.setAttribute("aria-label", isOpen ? "Close chat" : "Open chat assistant");
    launcher.textContent = "";
    launcher.appendChild(icon(isOpen ? "close" : "chat", 22));
    if (isOpen) window.setTimeout(function () { input.focus(); }, 100);
    scheduleMobilePlacement();
  }

  function insertAfter(reference, element) {
    if (!reference || !reference.parentNode) return false;
    reference.parentNode.insertBefore(element, reference.nextSibling);
    return true;
  }

  function createInvitation() {
    if (document.querySelector(".pcm-chat-invitation")) return;
    var invitation = document.createElement("aside");
    invitation.className = "pcm-chat-invitation";
    invitation.setAttribute("aria-labelledby", "pcm-chat-invitation-title");

    var copy = document.createElement("div");
    copy.className = "pcm-chat-invitation__copy";
    var title = document.createElement("strong");
    title.id = "pcm-chat-invitation-title";
    title.textContent = "Ask Me Anything";
    var description = document.createElement("span");
    description.textContent = "Questions about moving, pricing, packing, destinations—or something completely different? Just ask!";
    copy.appendChild(title);
    copy.appendChild(description);

    var openButton = document.createElement("button");
    openButton.className = "pcm-chat-invitation__open";
    openButton.type = "button";
    openButton.textContent = "Start a chat";
    openButton.addEventListener("click", function () {
      if (!isOpen) setOpen(true);
    });

    invitation.appendChild(copy);
    invitation.appendChild(openButton);

    var heading = document.querySelector("h1");
    if (!heading) return;
    var hero = heading.closest(".cm-hero");
    var actionRow = hero && hero.querySelector(".cm-hero-actions");
    if (actionRow && insertAfter(actionRow, invitation)) return;

    // Other owned route layouts place the route heading and introduction in
    // different wrappers. Find the first introductory paragraph after the H1.
    var current = heading;
    for (var depth = 0; depth < 4 && current.parentElement; depth += 1) {
      var siblings = Array.prototype.slice.call(current.parentElement.children);
      var currentIndex = siblings.indexOf(current);
      if (currentIndex >= 0) {
        var paragraph = null;
        for (var index = currentIndex + 1; index < siblings.length && !paragraph; index += 1) {
          var sibling = siblings[index];
          if (sibling.tagName === "P") paragraph = sibling;
          else paragraph = sibling.querySelector && sibling.querySelector("p");
        }
        if (paragraph && insertAfter(paragraph, invitation)) return;
      }
      current = current.parentElement;
      if (current.tagName === "MAIN" || current.tagName === "BODY") break;
    }
    insertAfter(heading, invitation);
  }

  function applyMobilePlacement() {
    mobilePlacementFrame = 0;
    if (!launcher || !collisionMedia.matches) {
      if (launcher) {
        ["position", "left", "top", "right", "bottom", "visibility", "pointerEvents"].forEach(function (property) {
          launcher.style[property] = launcherInitialState.style[property];
        });
        launcher.disabled = launcherInitialState.disabled;
        if (launcherInitialState.ariaHidden === null) launcher.removeAttribute("aria-hidden");
        else launcher.setAttribute("aria-hidden", launcherInitialState.ariaHidden);
      }
      return;
    }

    var width = launcher.offsetWidth || 56;
    var height = launcher.offsetHeight || 56;
    var margin = 12, gap = 8;
    var maxX = window.innerWidth - width - margin;
    var maxY = window.innerHeight - height - margin;
    var controls = Array.prototype.slice.call(document.querySelectorAll('button, a[href], input, select, textarea, [role="button"], [role="link"], [tabindex]:not([tabindex="-1"])')).filter(function (element) {
      if (element === launcher || launcher.contains(element) || element.disabled || element.closest("[hidden], [inert], [aria-hidden='true']")) return false;
      var style = window.getComputedStyle(element), rect = element.getBoundingClientRect();
      return style.display !== "none" && style.visibility !== "hidden" && Number(style.opacity) !== 0 && style.pointerEvents !== "none" &&
        rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < window.innerHeight && rect.right > 0 && rect.left < window.innerWidth;
    }).map(function (element) { return element.getBoundingClientRect(); });
    function isSafe(x, y) {
      return x >= margin && y >= margin && x <= maxX && y <= maxY && !controls.some(function (rect) {
        return x < rect.right + gap && x + width > rect.left - gap && y < rect.bottom + gap && y + height > rect.top - gap;
      });
    }
    var current = launcher.getBoundingClientRect();
    var placement = isSafe(current.left, current.top) ? { x: current.left, y: current.top } : null;
    if (!placement) {
      var bestDistance = Infinity;
      for (var y = margin; y <= maxY; y += 16) {
        for (var x = margin; x <= maxX; x += 16) {
          var distance = Math.abs(maxX - x) + Math.abs(maxY - y);
          if (distance < bestDistance && isSafe(x, y)) { placement = { x: x, y: y }; bestDistance = distance; }
        }
      }
    }

    if (!placement) {
      launcher.style.visibility = "hidden";
      launcher.style.pointerEvents = "none";
      launcher.disabled = true;
      launcher.setAttribute("aria-hidden", "true");
      return;
    }

    launcher.style.position = "fixed";
    launcher.style.left = Math.round(placement.x) + "px";
    launcher.style.top = Math.round(placement.y) + "px";
    launcher.style.right = "auto";
    launcher.style.bottom = "auto";
    launcher.style.visibility = launcherInitialState.style.visibility;
    launcher.style.pointerEvents = launcherInitialState.style.pointerEvents;
    launcher.disabled = launcherInitialState.disabled;
    if (launcherInitialState.ariaHidden === null) launcher.removeAttribute("aria-hidden");
    else launcher.setAttribute("aria-hidden", launcherInitialState.ariaHidden);
  }

  function scheduleMobilePlacement() {
    if (!mobilePlacementFrame) mobilePlacementFrame = window.requestAnimationFrame(applyMobilePlacement);
  }

  function watchMobilePlacement() {
    window.addEventListener("scroll", scheduleMobilePlacement, { passive: true });
    window.addEventListener("resize", scheduleMobilePlacement, { passive: true });
    window.addEventListener("orientationchange", scheduleMobilePlacement, { passive: true });
    if (collisionMedia.addEventListener) collisionMedia.addEventListener("change", scheduleMobilePlacement);
    else if (collisionMedia.addListener) collisionMedia.addListener(scheduleMobilePlacement);

    if (window.MutationObserver && document.body) {
      new MutationObserver(function (records) {
        var relevant = records.some(function (record) {
          return record.target !== launcher && !launcher.contains(record.target) &&
            record.target !== panel && !panel.contains(record.target);
        });
        if (relevant) scheduleMobilePlacement();
      }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "style", "hidden", "disabled", "aria-hidden", "aria-expanded"] });
    }
    if (window.ResizeObserver && document.body) {
      new ResizeObserver(scheduleMobilePlacement).observe(document.body);
    }
    scheduleMobilePlacement();
  }

  function requestReply() {
    var value = input.value.trim();
    if (!value || isPending) return;
    messages.push({ role: "user", content: value });
    input.value = "";
    isPending = true;
    send.disabled = true;
    renderMessages();
    fetch("/api/trpc/chat.message?batch=1", {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ 0: { json: { messages: messages } } })
    }).then(function (response) {
      if (!response.ok) throw new Error("Chat request failed");
      return response.json();
    }).then(function (payload) {
      var reply = payload && payload[0] && payload[0].result && payload[0].result.data && payload[0].result.data.json && payload[0].result.data.json.reply;
      messages.push({ role: "assistant", content: typeof reply === "string" && reply ? reply : "I'm sorry, I'm having trouble responding right now. Please call us at 1-877-485-6683 for immediate assistance." });
    }).catch(function () {
      messages.push({ role: "assistant", content: "I'm sorry, I'm having trouble responding right now. Please call us at 1-877-485-6683 for immediate assistance." });
    }).finally(function () {
      isPending = false;
      send.disabled = !input.value.trim();
      renderMessages();
    });
  }

  function init() {
    launcher = document.querySelector('button[data-loc="client/src/components/AIChatWidget.tsx:97"], button[aria-label="Open chat assistant"]');
    if (!launcher) {
      launcher = document.createElement("button");
      launcher.type = "button";
      launcher.className = "pcm-static-chat-button";
      launcher.setAttribute("aria-label", "Open chat assistant");
      document.body.appendChild(launcher);
    }
    launcher.classList.add("pcm-static-chat-button");
    launcherInitialState = {
      style: {
        position: launcher.style.position, left: launcher.style.left, top: launcher.style.top,
        right: launcher.style.right, bottom: launcher.style.bottom,
        visibility: launcher.style.visibility, pointerEvents: launcher.style.pointerEvents
      },
      disabled: launcher.disabled,
      ariaHidden: launcher.getAttribute("aria-hidden")
    };
    launcher.addEventListener("click", function () { setOpen(!isOpen); });
    createInvitation();

    panel = document.createElement("div");
    panel.className = "pcm-static-chat-panel";
    panel.hidden = true;
    panel.setAttribute("aria-label", "PCM Assistant");

    var header = document.createElement("div");
    header.className = "pcm-static-chat-header";
    var headerAvatar = document.createElement("div");
    headerAvatar.className = "pcm-static-chat-avatar";
    headerAvatar.appendChild(icon("chat", 16));
    var heading = document.createElement("div");
    heading.innerHTML = '<div class="pcm-static-chat-title">PCM Assistant</div><div class="pcm-static-chat-subtitle">Purely Canadian Movers</div>';
    var close = document.createElement("button");
    close.type = "button";
    close.className = "pcm-static-chat-close";
    close.setAttribute("aria-label", "Close");
    close.appendChild(icon("close", 18));
    close.addEventListener("click", function () { setOpen(false); });
    header.appendChild(headerAvatar); header.appendChild(heading); header.appendChild(close);

    messagesEl = document.createElement("div");
    messagesEl.className = "pcm-static-chat-messages";
    var form = document.createElement("form");
    form.className = "pcm-static-chat-form";
    form.addEventListener("submit", function (event) { event.preventDefault(); requestReply(); });
    input = document.createElement("input");
    input.className = "pcm-static-chat-input";
    input.type = "text";
    input.placeholder = "Ask about our services...";
    input.autocomplete = "off";
    input.addEventListener("input", function () { send.disabled = isPending || !input.value.trim(); });
    send = document.createElement("button");
    send.type = "submit";
    send.className = "pcm-static-chat-send";
    send.setAttribute("aria-label", "Send message");
    send.disabled = true;
    send.appendChild(icon("send", 15));
    form.appendChild(input); form.appendChild(send);
    panel.appendChild(header); panel.appendChild(messagesEl); panel.appendChild(form);
    document.body.appendChild(panel);
    renderMessages(); setOpen(false);
    watchMobilePlacement();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
}());
