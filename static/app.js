const app = document.querySelector("#app");
const zone = "Asia/Kolkata";
const state = { slots: [], selectedDate: null, selectedSlotId: null, booking: null, bookingDraft: { name: "", email: "" }, slotDraft: { date: "", time: "" }, notice: "", error: "", busy: false };

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

function dateParts(epoch) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit"
  }).formatToParts(new Date(epoch * 1000));
  return Object.fromEntries(parts.filter((part) => part.type !== "literal").map(({ type, value }) => [type, value]));
}

function dateKey(epoch) {
  const parts = dateParts(epoch);
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function formatDate(epoch, options = { weekday: "long", month: "long", day: "numeric" }) {
  return new Intl.DateTimeFormat("en-IN", { ...options, timeZone: zone }).format(new Date(epoch * 1000));
}

function formatTime(epoch) {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: zone, hour: "numeric", minute: "2-digit"
  }).format(new Date(epoch * 1000));
}

function shiftedDateKey(days) {
  const today = dateParts(Date.now() / 1000);
  const date = new Date(Date.UTC(Number(today.year), Number(today.month) - 1, Number(today.day) + days));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
}

function timeInKolkata() {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  }).format(new Date());
}

async function request(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { "Content-Type": "application/json", ...options.headers }
  });
  const payload = await response.json();
  if (!response.ok) throw Object.assign(new Error(payload.error || "Something went wrong."), { status: response.status });
  return payload;
}

function noticeMarkup() {
  if (state.error) return `<div class="notice notice-error" role="alert">${escapeHtml(state.error)}</div>`;
  if (state.notice) return `<div class="notice" role="status">${escapeHtml(state.notice)}</div>`;
  return "";
}

function renderHost() {
  const shareUrl = `${window.location.origin}/book/demo`;
  const available = state.slots.filter((slot) => !slot.booked && slot.start_at * 1000 > Date.now());
  const bookings = state.slots.filter((slot) => slot.booked);
  app.innerHTML = `
    <div class="host-heading">
      <div><p class="eyebrow">Your calendar, made simple</p><h1>Good things start with a conversation.</h1><p class="lede">Set a few times that work for you. Clients can choose a 30-minute session without the back-and-forth.</p></div>
      <span class="demo-pill"><span class="demo-dot"></span> Demo host view</span>
    </div>
    <section class="host-toolbar" aria-label="Booking page link">
      <div class="host-toolbar-copy"><strong>Your client booking link</strong><span id="share-url">${escapeHtml(shareUrl)}</span></div>
      <div class="toolbar-actions"><button class="button" id="copy-link" type="button">Copy booking link</button><a class="button button-secondary" href="/book/demo">Preview page</a></div>
    </section>
    <div class="host-grid">
      <section class="panel" aria-labelledby="availability-title">
        <div class="panel-header"><div><h2 id="availability-title">Add availability</h2><p class="panel-subtitle">Create a 30-minute appointment time.</p></div><span class="timezone-pill">IST · UTC+05:30</span></div>
        <form id="slot-form">
          <div class="form-row">
            <div class="field"><label for="slot-date">Date</label><input id="slot-date" name="date" type="date" value="${escapeHtml(state.slotDraft.date)}" required></div>
            <div class="field"><label for="slot-time">Start time</label><input id="slot-time" name="time" type="time" step="1800" value="${escapeHtml(state.slotDraft.time)}" required></div>
          </div>
          <p class="hint">Choose a future time within the next 7 days. Times are interpreted in Asia/Kolkata.</p>
          <button class="button" type="submit" ${state.busy ? "disabled" : ""}>Add 30-minute slot</button>
        </form>
        <div class="divider"></div>
        <div class="list-section">
          <div class="section-title"><h3>Available times</h3><span class="count">${available.length}</span></div>
          ${available.length ? available.map((slot) => `<div class="slot-row"><div class="slot-main"><div class="slot-date">${escapeHtml(formatDate(slot.start_at))}</div><div class="slot-time">${escapeHtml(formatTime(slot.start_at))} · 30 minutes</div></div><span class="status-pill">Open</span></div>`).join("") : `<div class="empty-state">No open times yet. Add an appointment above to share your booking page.</div>`}
        </div>
      </section>
      <section class="panel" aria-labelledby="bookings-title">
        <div class="panel-header"><div><h2 id="bookings-title">Your bookings</h2><p class="panel-subtitle">Client appointments appear here as soon as they book.</p></div><span class="timezone-pill">IST · UTC+05:30</span></div>
        <div class="list-section">
          <div class="section-title"><h3>Confirmed appointments</h3><span class="count">${bookings.length}</span></div>
          ${bookings.length ? bookings.map((slot) => `<div class="booking-row"><div class="slot-main"><div class="slot-date">${escapeHtml(formatDate(slot.start_at))} · ${escapeHtml(formatTime(slot.start_at))}</div><div class="booking-person">${escapeHtml(slot.booking.name)}</div><div class="booking-email">${escapeHtml(slot.booking.email)}</div></div><span class="status-pill status-booked">Booked</span></div>`).join("") : `<div class="empty-state">No bookings yet. Share your booking link to let a client reserve a time.</div>`}
        </div>
      </section>
    </div>
    ${noticeMarkup()}`;

  const dateInput = document.querySelector("#slot-date");
  const timeInput = document.querySelector("#slot-time");
  dateInput.min = shiftedDateKey(0);
  dateInput.max = shiftedDateKey(7);
  const updateTimeMinimum = () => {
    timeInput.min = dateInput.value === shiftedDateKey(0) ? timeInKolkata() : "";
  };
  dateInput.addEventListener("change", updateTimeMinimum);
  updateTimeMinimum();
  document.querySelector("#copy-link").addEventListener("click", copyLink);
  document.querySelector("#slot-form").addEventListener("submit", addSlot);
}

async function copyLink() {
  try {
    await navigator.clipboard.writeText(`${window.location.origin}/book/demo`);
    state.error = "";
    state.notice = "Booking link copied. Share it with your client.";
  } catch {
    state.error = "Copy was blocked by your browser. Select and copy the booking link shown above.";
    state.notice = "";
  }
  await loadHost();
}

async function addSlot(event) {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  state.slotDraft = { date: form.get("date"), time: form.get("time") };
  const startLocal = `${state.slotDraft.date}T${state.slotDraft.time}`;
  state.busy = true;
  state.error = "";
  state.notice = "";
  renderHost();
  try {
    await request("/api/slots", { method: "POST", body: JSON.stringify({ start_local: startLocal }) });
    state.slotDraft = { date: "", time: "" };
    state.notice = "Your new time is ready to book.";
    await loadHost();
  } catch (error) {
    state.error = error.message;
    state.busy = false;
    renderHost();
  }
}

function renderBook() {
  if (state.booking) return renderConfirmation();
  const available = state.slots;
  const dates = [...new Set(available.map((slot) => dateKey(slot.start_at)))];
  if (!dates.includes(state.selectedDate)) state.selectedDate = dates[0] || null;
  const daySlots = available.filter((slot) => dateKey(slot.start_at) === state.selectedDate);
  const selected = available.find((slot) => slot.id === state.selectedSlotId);
  app.innerHTML = `
    <div class="booking-layout">
      <section class="consultant-card" aria-label="Consultant details">
        <div class="consultant-avatar" aria-hidden="true">A</div><p class="eyebrow">Your demo consultant</p><h1>Alex Morgan</h1><p class="consultant-role">Independent business consultant</p>
        <p class="consultant-bio">Bring a question, a challenge, or an idea you want to move forward. This is a relaxed first conversation focused on what matters to you.</p>
        <div class="meeting-detail"><span class="detail-icon" aria-hidden="true">30</span><span>30-minute consultation</span></div>
        <div class="meeting-detail"><span class="detail-icon" aria-hidden="true">⌖</span><span>Online conversation details shared separately</span></div>
      </section>
      <section class="booking-card" aria-labelledby="booking-title">
        <p class="eyebrow">A little time for your next big thing</p><h2 id="booking-title">Choose a date &amp; time</h2><p class="booking-card-intro">Pick a time that works for you. Your appointment will last 30 minutes.</p>
        ${available.length ? `
          <div class="date-list" aria-label="Available dates">${dates.map((date) => {
            const firstSlot = available.find((slot) => dateKey(slot.start_at) === date);
            return `<button class="date-button" type="button" data-date="${date}" aria-pressed="${date === state.selectedDate}"><span class="date-weekday">${escapeHtml(formatDate(firstSlot.start_at, { weekday: "short" }))}</span><span class="date-day">${escapeHtml(formatDate(firstSlot.start_at, { month: "short", day: "numeric" }))}</span></button>`;
          }).join("")}</div>
          <div class="time-grid" aria-label="Available times">${daySlots.map((slot) => `<button class="time-button" type="button" data-slot="${slot.id}" aria-pressed="${slot.id === state.selectedSlotId}">${escapeHtml(formatTime(slot.start_at))}</button>`).join("")}</div>
          <p class="timezone-note"><span aria-hidden="true">◷</span> All times are in Asia/Kolkata (IST, UTC+05:30)</p>
          ${selected ? `<div class="divider"></div><form id="booking-form"><div class="selected-summary"><span aria-hidden="true">✓</span>${escapeHtml(formatDate(selected.start_at))} at ${escapeHtml(formatTime(selected.start_at))} · 30 minutes</div>
            <div class="form-fields"><div class="field"><label for="client-name">Your name</label><input id="client-name" name="name" autocomplete="name" maxlength="120" value="${escapeHtml(state.bookingDraft.name)}" required placeholder="e.g. Sam Patel"></div><div class="field"><label for="client-email">Email address</label><input id="client-email" name="email" type="email" autocomplete="email" maxlength="254" value="${escapeHtml(state.bookingDraft.email)}" required placeholder="you@example.com"></div></div>
            <button class="button booking-submit" type="submit" ${state.busy ? "disabled" : ""}>Confirm appointment</button>
            ${noticeMarkup()}</form>` : `${noticeMarkup()}<p class="hint">Select a time to enter your details and confirm.</p>`}` : `<div class="empty-state">There are no available appointments right now. Please check back later.</div><p class="timezone-note" style="margin-top:14px">All times are in Asia/Kolkata (IST, UTC+05:30)</p>`}
      </section>
    </div>`;
  document.querySelectorAll("[data-date]").forEach((button) => button.addEventListener("click", () => {
    state.selectedDate = button.dataset.date;
    state.selectedSlotId = null;
    state.error = "";
    state.notice = "";
    renderBook();
  }));
  document.querySelectorAll("[data-slot]").forEach((button) => button.addEventListener("click", () => {
    state.selectedSlotId = Number(button.dataset.slot);
    state.error = "";
    state.notice = "";
    renderBook();
  }));
  document.querySelector("#booking-form")?.addEventListener("submit", submitBooking);
}

function renderConfirmation() {
  const booking = state.booking;
  app.innerHTML = `<section class="confirmation" aria-labelledby="confirmation-title"><div class="confirmation-mark" aria-hidden="true">✓</div><p class="eyebrow">You’re all set</p><h1 id="confirmation-title">Your time is confirmed.</h1><p>Thanks, ${escapeHtml(booking.name)}. Your 30-minute conversation is booked. You can keep this page for your appointment details.</p><div class="confirmation-details"><strong>${escapeHtml(formatDate(booking.start_at))} at ${escapeHtml(formatTime(booking.start_at))}</strong><span>30-minute consultation with Alex Morgan</span><span>${escapeHtml(booking.email)}</span><span>Asia/Kolkata (IST, UTC+05:30)</span></div><a class="button button-secondary" href="/book/demo">Back to available times</a></section>`;
}

async function submitBooking(event) {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  state.bookingDraft = { name: form.get("name"), email: form.get("email") };
  state.busy = true;
  state.error = "";
  renderBook();
  try {
    const result = await request("/api/bookings", {
      method: "POST",
      body: JSON.stringify({ slot_id: state.selectedSlotId, name: form.get("name"), email: form.get("email") })
    });
    state.booking = result.booking;
    state.bookingDraft = { name: "", email: "" };
    renderBook();
  } catch (error) {
    state.busy = false;
    state.error = error.message;
    if (error.status === 409) {
      state.selectedSlotId = null;
      try {
        const refreshed = await request("/api/slots");
        state.slots = refreshed.slots;
      } catch {
        state.error = "That time may have just been booked. Reload to see the latest availability.";
      }
    }
    renderBook();
  }
}

async function loadHost() {
  try {
    const result = await request("/api/host");
    state.slots = result.slots;
    state.busy = false;
    renderHost();
  } catch (error) {
    app.innerHTML = `<div class="empty-state" role="alert">${escapeHtml(error.message)} <button class="button button-secondary" id="retry" type="button">Try again</button></div>`;
    document.querySelector("#retry").addEventListener("click", loadHost);
  }
}

async function loadBook() {
  try {
    const result = await request("/api/slots");
    state.slots = result.slots;
    renderBook();
  } catch (error) {
    app.innerHTML = `<div class="empty-state" role="alert">${escapeHtml(error.message)} <button class="button button-secondary" id="retry" type="button">Try again</button></div>`;
    document.querySelector("#retry").addEventListener("click", loadBook);
  }
}

if (window.location.pathname === "/book/demo") loadBook();
else loadHost();
