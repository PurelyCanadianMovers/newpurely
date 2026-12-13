(function () {
  "use strict";

  var root = document;
  var navGroups = {
    Services: [
      ["Services Overview", "/services/"],
      ["Local Moving", "/local/"],
      ["Long-Distance Moving", "/long-distance/"],
      ["Cross-Country Moves", "/cross-country-movers/"],
      ["Canada–USA Moves", "/canada-usa/"],
      ["BC to Washington Movers", "/bc-to-washington-movers/"],
      ["Vancouver to Seattle Movers", "/vancouver-to-seattle-movers/"],
      ["Seattle to Vancouver Movers", "/seattle-to-vancouver-movers/"],
      ["Overseas Moving", "/overseas/"],
      ["Storage Solutions", "/storage/"],
      ["Office & Corporate Moves", "/office/"],
      ["Packing Services", "/packing/"],
      ["Valuation & Declared Value Protection", "/valuation-coverage-protection/"]
    ],
    "Local Moves": [
      ["Local Moving Overview", "/local/"],
      ["Vancouver", "/vancouver/"],
      ["Coquitlam", "/coquitlam/"],
      ["Surrey", "/surrey/"],
      ["Burnaby", "/burnaby/"],
      ["North Vancouver", "/north-vancouver/"],
      ["Langley", "/langley/"],
      ["Richmond", "/richmond/"],
      ["New Westminster", "/new-westminster/"],
      ["Delta", "/delta/"],
      ["Port Moody", "/port-moody/"],
      ["White Rock", "/white-rock/"],
      ["Abbotsford", "/moving-in-abbotsford-bc/"],
      ["Maple Ridge", "/maple-ridge/"],
      ["Pitt Meadows", "/pitt-meadows/"]
    ],
    "Long-Distance": [
      ["Long-Distance Overview", "/long-distance/"],
      ["Vancouver Movers", "/vancouver-long-distance-movers/"],
      ["Toronto Movers", "/toronto-long-distance-movers/"],
      ["Montreal Movers", "/montreal-long-distance-movers/"],
      ["Ottawa Movers", "/ottawa-long-distance-movers/"],
      ["Calgary Movers", "/calgary-long-distance-movers/"],
      ["Edmonton Movers", "/edmonton-long-distance-movers/"],
      ["Winnipeg Long-Distance Movers", "/winnipeg-long-distance-movers/"],
      ["Victoria Movers", "/victoria-long-distance-movers/"],
      ["Halifax Movers", "/halifax-long-distance-movers/"]
    ]
  };

  function closeMenus(except) {
    root.querySelectorAll(".pcm-static-dropdown").forEach(function (menu) {
      if (menu !== except) {
        menu.hidden = true;
        if (menu._button) menu._button.setAttribute("aria-expanded", "false");
      }
    });
  }

  function makeLink(label, href) {
    var link = document.createElement("a");
    link.href = href;
    link.textContent = label;
    return link;
  }

  function initDesktop() {
    root.querySelectorAll("header button").forEach(function (button) {
      var label = button.textContent.trim();
      if (!navGroups[label] || button.getAttribute("aria-label")) return;
      var parent = button.parentElement;
      if (!parent || parent.querySelector(".pcm-static-dropdown")) return;
      parent.classList.add("pcm-static-nav-parent");
      var menu = document.createElement("div");
      menu.className = "pcm-static-dropdown";
      menu.hidden = true;
      menu.setAttribute("role", "menu");
      navGroups[label].forEach(function (item) { menu.appendChild(makeLink(item[0], item[1])); });
      menu._button = button;
      parent.appendChild(menu);
      button.setAttribute("aria-haspopup", "true");
      button.setAttribute("aria-expanded", "false");
      button.addEventListener("click", function (event) {
        event.preventDefault();
        event.stopPropagation();
        closeMenus(menu);
        menu.hidden = !menu.hidden;
        button.setAttribute("aria-expanded", String(!menu.hidden));
      });
    });
  }

  function initMobile() {
    var trigger = root.querySelector('header button[aria-label="Open menu"]');
    if (!trigger || root.querySelector(".pcm-static-mobile")) return;
    var panel = document.createElement("nav");
    panel.className = "pcm-static-mobile";
    panel.setAttribute("aria-label", "Mobile navigation");
    var close = document.createElement("button");
    close.type = "button";
    close.setAttribute("aria-label", "Close menu");
    close.textContent = "Close";
    panel.appendChild(close);
    [["Home", "/"], ["Services", "/services/", navGroups.Services], ["Local Moves", "/local/", navGroups["Local Moves"]], ["Long-Distance", "/long-distance/", navGroups["Long-Distance"]], ["Storage", "/storage/"], ["Our Network", "/our-network/"], ["Blog", "/blog/"], ["Reviews", "/testimonials/"], ["Contact", "/contact/"]].forEach(function (item) {
      var group = document.createElement("div");
      var parentLink = makeLink(item[0], item[1]);
      group.appendChild(parentLink);
      if (item[2] && item[0] !== "Long-Distance") {
        var subnav = document.createElement("div");
        subnav.className = "pcm-static-mobile-subnav";
        item[2].slice(1).forEach(function (child) {
          if (item[0] !== "Services" || child[1] !== "/long-distance/") {
            subnav.appendChild(makeLink(child[0], child[1]));
            return;
          }
          var row = document.createElement("div");
          row.className = "pcm-static-mobile-long-distance-row";
          row.appendChild(makeLink(child[0], child[1]));
          var disclosure = document.createElement("button");
          disclosure.type = "button";
          disclosure.className = "pcm-static-mobile-long-distance-toggle";
          disclosure.setAttribute("aria-label", "Show Long-Distance destinations");
          disclosure.setAttribute("aria-expanded", "false");
          disclosure.setAttribute("aria-controls", "pcm-static-mobile-long-distance-destinations");
          disclosure.innerHTML = '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m6 9 6 6 6-6"></path></svg>';
          var destinations = document.createElement("div");
          destinations.id = "pcm-static-mobile-long-distance-destinations";
          destinations.className = "pcm-static-mobile-long-distance-destinations";
          destinations.hidden = true;
          navGroups["Long-Distance"].slice(1).forEach(function (city) { destinations.appendChild(makeLink(city[0], city[1])); });
          disclosure.addEventListener("click", function () {
            destinations.hidden = !destinations.hidden;
            disclosure.setAttribute("aria-expanded", String(!destinations.hidden));
          });
          row.appendChild(disclosure);
          subnav.appendChild(row);
          subnav.appendChild(destinations);
        });
        group.appendChild(subnav);
      }
      panel.appendChild(group);
    });
    root.body.appendChild(panel);
    function closeMobile() {
      panel.classList.remove("is-open");
      var destinations = panel.querySelector(".pcm-static-mobile-long-distance-destinations");
      var disclosure = panel.querySelector(".pcm-static-mobile-long-distance-toggle");
      if (destinations) destinations.hidden = true;
      if (disclosure) disclosure.setAttribute("aria-expanded", "false");
      trigger.setAttribute("aria-expanded", "false");
      trigger.focus();
    }
    trigger.addEventListener("click", function (event) {
      event.preventDefault();
      if (panel.classList.contains("is-open")) { closeMobile(); return; }
      panel.classList.add("is-open");
      trigger.setAttribute("aria-expanded", "true");
      close.focus();
    });
    close.addEventListener("click", closeMobile);
    root.addEventListener("keydown", function (event) {
      if (event.key === "Escape" && panel.classList.contains("is-open")) closeMobile();
    });
  }

  function init() {
    initDesktop();
    initMobile();
    root.addEventListener("click", function (event) {
      var chatUiSelector = ".pcm-static-chat-button, .pcm-static-chat-panel, .pcm-chat-nudge";
      var path = event.composedPath ? event.composedPath() : [event.target];
      if (path.some(function (node) {
        return node && node.matches && node.matches(chatUiSelector);
      })) return;
      closeMenus(null);
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
