(function () {
  "use strict";

  if (window.location.pathname.replace(/\/+$/, "/") !== "/local-movers-port-moody-bc/") return;
  if (!document.querySelector('meta[name="pcm-static-page"]')) return;

  var form = Array.from(document.querySelectorAll("form")).find(function (candidate) {
    return candidate.querySelector("#qf-from[name='movingFrom']")
      && candidate.querySelector("#qf-to[name='movingTo']");
  });
  if (!form || form.dataset.pcmStaticInteraction === "ready") return;
  form.dataset.pcmStaticInteraction = "ready";

  var moveSelect = form.querySelector("select");
  var sizeSelect = form.querySelectorAll("select")[1];
  if (!moveSelect || !sizeSelect) return;

  function revealNativeSelect(select, trigger, name) {
    select.removeAttribute("aria-hidden");
    select.removeAttribute("tabindex");
    select.removeAttribute("style");
    select.name = name;
    select.style.cssText = "display:block;position:static;width:100%;height:36px;margin-top:4px;padding:4px 10px;border:1px solid #d1d5db;border-radius:6px;background:transparent;color:inherit;font:inherit;clip:auto;overflow:visible";
    if (trigger) trigger.hidden = true;
  }
  revealNativeSelect(moveSelect, moveSelect.previousElementSibling, "moveType");
  revealNativeSelect(sizeSelect, sizeSelect.previousElementSibling, "homeSize");

  var fields = {
    name: form.querySelector("#qf-name"),
    phone: form.querySelector("#qf-phone"),
    email: form.querySelector("#qf-email"),
    movingFrom: form.querySelector("#qf-from"),
    movingTo: form.querySelector("#qf-to"),
    moveDate: form.querySelector("#qf-date"),
    details: form.querySelector("#qf-details")
  };
  var submit = form.querySelector("button[type='submit']");
  if (!submit || Object.values(fields).some(function (field) { return !field; })) return;

  var errors = document.createElement("div");
  errors.setAttribute("aria-live", "polite");
  errors.setAttribute("aria-atomic", "true");
  form.insertBefore(errors, form.firstChild);
  var pending = false;

  function messageFor(key, value) {
    var trimmed = value.trim();
    if (key === "name") {
      if (!trimmed) return "Full name is required";
      return /^[^\d]{2,80}$/.test(trimmed) ? "" : "Please enter a valid name (2–80 characters, no numbers)";
    }
    if (key === "phone") {
      if (!value) return "Phone number is required";
      var digits = value.replace(/\D/g, "");
      return digits.length === 10 || digits.length === 11 ? "" : "Enter a valid 10-digit Canadian or US phone number";
    }
    if (key === "email") {
      if (!value) return "Email address is required";
      return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmed) ? "" : "Please enter a valid email address";
    }
    if (key === "movingFrom" || key === "movingTo") {
      var label = key === "movingFrom" ? "Origin city or postal code" : "Destination city or postal code";
      if (!value) return label + " is required";
      if (value.length < 2) return "Please enter at least 2 characters";
      if (value.length > 100) return "Maximum 100 characters";
      return "";
    }
    if (key === "moveDate" && value) {
      var today = new Date();
      var localToday = new Date(today.getFullYear(), today.getMonth(), today.getDate());
      var selected = new Date(value + "T00:00:00");
      return selected >= localToday ? "" : "Move date cannot be in the past";
    }
    if (key === "details" && value.length > 1000) return "Maximum 1,000 characters";
    return "";
  }

  function clearFieldError(field) {
    field.removeAttribute("aria-invalid");
    var old = field.parentElement && field.parentElement.querySelector("[data-pcm-error-for='" + field.id + "']");
    if (old) old.remove();
  }

  function setFieldError(field, message) {
    field.setAttribute("aria-invalid", "true");
    var old = field.parentElement.querySelector("[data-pcm-error-for='" + field.id + "']");
    if (!old) {
      old = document.createElement("p");
      old.dataset.pcmErrorFor = field.id;
      old.className = "font-body text-xs text-red-600 mt-1";
      old.setAttribute("role", "alert");
      field.insertAdjacentElement("afterend", old);
    }
    old.textContent = message;
  }

  function clearFormMessage() {
    errors.replaceChildren();
  }

  function validate() {
    var valid = true;
    clearFormMessage();
    Object.keys(fields).forEach(function (key) {
      var message = messageFor(key, fields[key].value);
      clearFieldError(fields[key]);
      if (message) {
        setFieldError(fields[key], message);
        valid = false;
      }
    });
    if (!moveSelect.value) {
      moveSelect.setAttribute("aria-invalid", "true");
      valid = false;
      errors.textContent = "Please select a move type";
    }
    if (!sizeSelect.value) {
      sizeSelect.setAttribute("aria-invalid", "true");
      valid = false;
      errors.textContent = errors.textContent ? errors.textContent + "; Please select a home / office size" : "Please select a home / office size";
    }
    return valid;
  }

  Object.values(fields).forEach(function (field) {
    field.addEventListener("input", function () { clearFieldError(field); clearFormMessage(); });
    field.addEventListener("change", function () { clearFieldError(field); clearFormMessage(); });
  });
  [moveSelect, sizeSelect].forEach(function (select) {
    select.addEventListener("change", function () { select.removeAttribute("aria-invalid"); clearFormMessage(); });
  });

  form.addEventListener("submit", async function (event) {
    event.preventDefault();
    if (pending || !validate()) return;
    pending = true;
    submit.disabled = true;
    var originalLabel = submit.textContent;
    submit.textContent = "Sending…";

    var payload = {
      name: fields.name.value,
      phone: fields.phone.value,
      email: fields.email.value,
      movingFrom: fields.movingFrom.value,
      movingTo: fields.movingTo.value,
      moveType: moveSelect.value || "Not specified",
      homeSize: sizeSelect.value || "Not specified",
      moveDate: fields.moveDate.value,
      details: fields.details.value
    };

    try {
      var response = await window.fetch("/api/trpc/contact.submit?batch=1", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ "0": { json: payload } })
      });
      var result = await response.json();
      var item = Array.isArray(result) ? result[0] : result;
      var responseData = item && item.result && item.result.data;
      var data = responseData && (responseData.json || responseData);
      if (!response.ok || !data || data.success !== true) throw new Error("Estimate request failed");

      var success = document.createElement("div");
      success.className = "text-center py-10";
      success.innerHTML = '<div class="w-14 h-14 rounded-full bg-green-100 flex items-center justify-center mx-auto mb-4" aria-hidden="true">✓</div><h3 class="font-heading text-xl font-bold text-slate-900 mb-2">Thank You!</h3><p class="font-body text-gray-600 max-w-sm mx-auto">We\'ve received your request and will be in touch within 24 hours. For immediate help, call <a class="text-[#CC1A1A] font-semibold hover:underline" href="tel:18774856683">1-877-485-6683</a>.</p>';
      form.replaceWith(success);
    } catch (_) {
      errors.className = "flex items-start gap-2 rounded-lg bg-red-50 border border-red-200 px-4 py-3 font-body text-sm text-red-700";
      errors.innerHTML = 'Something went wrong. Please try again or call <a class="underline font-semibold" href="tel:18774856683">1-877-485-6683</a>.';
      submit.disabled = false;
      submit.textContent = originalLabel;
      pending = false;
    }
  });
})();
