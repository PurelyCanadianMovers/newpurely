(() => {
  const data = JSON.parse(document.getElementById('landing-data').textContent);
  const routeData = { Vancouver: data.vancouver, Toronto: data.toronto };
  const tabs = [...document.querySelectorAll('.route-tab')];
  const grid = document.getElementById('route-grid');
  const origin = document.getElementById('origin');
  const destination = document.getElementById('destination');
  const routePriceField = document.getElementById('route-starting-price');
  const routePriceLabel = document.getElementById('selected-route-price');
  const service = document.getElementById('service');
  const size = document.getElementById('size');
  const ackWrap = document.getElementById('economy-ack');
  const ack = document.getElementById('economyAcknowledgement');
  const form = document.getElementById('estimate-form');
  const message = document.getElementById('form-message');
  const submitButton = document.getElementById('submit-button');
  let activeCity = 'Vancouver';
  let submitting = false;

  // Live submission is restricted to the intended production URL. Local files,
  // localhost previews, and alternate hosts always use the simulation.
  const liveSubmissionEnabled = form.dataset.submitMode === 'production'
    && location.hostname === 'purelycanadianmovers.com'
    && location.pathname === '/long-distance-moves-from-699/';

  function updateRoutePrice() {
    const key = origin.value.startsWith('Vancouver') ? 'Vancouver' : origin.value.startsWith('Toronto') ? 'Toronto' : '';
    const match = key && routeData[key].find(route => route.destination === destination.value);
    routePriceField.value = match ? String(match.price) : '';
    routePriceLabel.textContent = match
      ? `Selected route starting price: $${match.price.toLocaleString('en-CA')} CAD`
      : 'No listed starting price for this route. Request an estimate for a written quote.';
  }

  function renderRoutes(city) {
    activeCity = city;
    const routes = routeData[city];
    const from = city === 'Vancouver' ? 'Vancouver, BC' : 'Toronto, ON';
    origin.value = from;
    destination.innerHTML = '<option value="">Choose a destination</option>';
    routes.forEach(({ destination: dest }) => destination.add(new Option(dest, dest)));
    grid.innerHTML = routes.map(({ destination: dest, price }) => `<article class="route-card"><strong>${dest.split(',')[0]}</strong><span class="route-price">$${price.toLocaleString('en-CA')}</span><span class="route-label">Starting price · CAD</span><a class="route-cta" href="#estimate" data-destination="${dest}">Get estimate</a></article>`).join('');
    tabs.forEach(tab => {
      const selected = tab.dataset.origin.startsWith(city);
      tab.classList.toggle('active', selected);
      tab.setAttribute('aria-selected', String(selected));
    });
    updateRoutePrice();
  }

  function resetButton() {
    submitting = false;
    submitButton.disabled = false;
    submitButton.removeAttribute('aria-busy');
    submitButton.textContent = 'GET MY FREE MOVING ESTIMATE';
  }

  function resetFormAfterSuccess() {
    form.reset();
    ackWrap.hidden = true;
    ack.required = false;
    routePriceField.value = '';
    updateRoutePrice();
  }

  function buildEstimatePayload() {
    const formData = new FormData(form);
    const details = [
      `Service selected: ${service.value}`,
      `Selected starting price: ${routePriceField.value ? `$${Number(routePriceField.value).toLocaleString('en-CA')} CAD` : 'No listed route price'}`,
      `Economy flexible-scheduling acknowledgement: ${service.value.startsWith('Economy') ? (ack.checked ? 'Accepted' : 'Not accepted') : 'Not applicable'}`,
      formData.get('comments') ? `Additional information: ${String(formData.get('comments')).trim()}` : ''
    ].filter(Boolean).join('\n');

    return {
      name: String(formData.get('name') || '').trim(),
      email: String(formData.get('email') || '').trim(),
      phone: String(formData.get('phone') || '').trim(),
      moveType: String(formData.get('leadClassification') || 'Economy Long Distance Moving'),
      homeSize: String(formData.get('size') || ''),
      movingFrom: String(formData.get('origin') || '').trim(),
      movingTo: String(formData.get('destination') || '').trim(),
      moveDate: String(formData.get('date') || ''),
      details
    };
  }

  async function submitProductionEstimate(estimate) {
    const response = await fetch('/api/trpc/contact.submit', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', 'accept': 'application/json' },
      body: JSON.stringify({ json: estimate })
    });
    const payload = await response.json().catch(() => null);
    const result = payload?.result?.data?.json;
    if (!response.ok || payload?.error || result?.success !== true) {
      const errorMessage = payload?.error?.message || result?.message || 'We could not send your estimate request. Please call 1-877-485-6683.';
      throw new Error(errorMessage);
    }
  }

  tabs.forEach(tab => tab.addEventListener('click', () => renderRoutes(tab.dataset.origin.startsWith('Vancouver') ? 'Vancouver' : 'Toronto')));
  grid.addEventListener('click', event => {
    const link = event.target.closest('[data-destination]');
    if (!link) return;
    destination.value = link.dataset.destination;
    updateRoutePrice();
  });
  origin.addEventListener('change', () => {
    const city = origin.value.startsWith('Vancouver') ? 'Vancouver' : origin.value.startsWith('Toronto') ? 'Toronto' : '';
    if (city) {
      renderRoutes(city);
    } else {
      destination.innerHTML = '<option value="">Choose a destination</option>';
      grid.innerHTML = '';
      tabs.forEach(tab => {
        tab.classList.remove('active');
        tab.setAttribute('aria-selected', 'false');
      });
    }
    updateRoutePrice();
  });
  destination.addEventListener('change', updateRoutePrice);
  service.addEventListener('change', () => {
    const economy = service.value.startsWith('Economy');
    ackWrap.hidden = !economy;
    ack.required = economy;
    if (!economy) ack.checked = false;
  });

  const phone = form.elements.namedItem('phone');
  phone.addEventListener('input', () => {
    const digits = phone.value.replace(/\D/g, '');
    phone.setCustomValidity(digits.length >= 7 && digits.length <= 15 ? '' : 'Enter a phone number with 7 to 15 digits.');
  });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submitting) return;
    message.textContent = '';
    message.classList.remove('error');
    if (!form.reportValidity()) return;

    submitting = true;
    submitButton.disabled = true;
    submitButton.setAttribute('aria-busy', 'true');
    submitButton.textContent = liveSubmissionEnabled ? 'SENDING REQUEST…' : 'PROCESSING REQUEST…';

    try {
      if (liveSubmissionEnabled) {
        await submitProductionEstimate(buildEstimatePayload());
        resetFormAfterSuccess();
        message.textContent = 'Thank you. Your estimate request was received. Our team will follow up using the contact details you provided.';
      } else {
        const localSubmit = window.PCM_ECONOMY_LOCAL_SUBMIT;
        if (typeof localSubmit !== 'function') {
          throw new Error('Online submission is available only on the published landing page. No request was sent.');
        }
        const result = await localSubmit(buildEstimatePayload());
        if (result?.success !== true) throw new Error('The request could not be completed.');
        resetFormAfterSuccess();
        message.textContent = result.message;
      }
    } catch (error) {
      message.classList.add('error');
      message.textContent = liveSubmissionEnabled
        ? 'We could not send your estimate request. Please try again or call 1-877-485-6683.'
        : (error?.message || 'The request could not be completed.');
    } finally {
      resetButton();
    }
  });

  renderRoutes(activeCity);
})();

