(() => {
  'use strict';
  const L = window.L;
  const city = [12.953, 77.595];

  function createMap(container) {
    const map = L.map(container, { scrollWheelZoom: false, minZoom: 2, maxZoom: 19 });
    const notice = container.parentElement.querySelector('.tile-notice');
    const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      referrerPolicy: 'origin', maxZoom: 19
    });
    tiles.on('tileerror', () => { notice.hidden = false; });
    tiles.on('tileload', () => { notice.hidden = true; });
    tiles.addTo(map);
    new ResizeObserver(() => map.invalidateSize({ animate: false })).observe(container);
    return map;
  }

  function pinIcon(number) {
    return L.divIcon({
      className: 'map-marker', iconSize: [32, 32], iconAnchor: [16, 37], popupAnchor: [0, -35],
      html: '<span>' + number + '</span>'
    });
  }

  function editPin(container) {
    const latitude = document.querySelector('#latitude');
    const longitude = document.querySelector('#longitude');
    const confirm = document.querySelector('[name="confirmPin"]');
    const locate = document.querySelector('#locate-stall');
    const status = document.querySelector('#pin-status');
    const map = createMap(container);
    const marker = L.marker(city, { draggable: true, title: 'Stall pin', icon: pinIcon('●') });
    let locationRequest = 0;

    function changed() {
      // A delayed location fix must never overwrite a pin the vendor just moved.
      locationRequest++;
      locate.disabled = false;
      confirm.checked = false;
      status.textContent = 'Pin changed. Check the spot and confirm to save it.';
    }

    function choose(position) {
      const point = position.wrap();
      changed();
      latitude.value = point.lat.toFixed(6);
      longitude.value = point.lng.toFixed(6);
      map.setView(point, Math.max(18, map.getZoom()), { animate: false });
      marker.setLatLng(point).addTo(map);
    }

    locate.hidden = false;
    locate.addEventListener('click', () => {
      const request = ++locationRequest;
      const unavailable = error => {
        if (request !== locationRequest) return;
        locate.disabled = false;
        const reason = error?.code === 1 ? 'Location access denied.' : 'Location unavailable.';
        status.textContent = reason + ' Tap the map or enter the stall coordinates below.';
      };
      if (!navigator.geolocation) return unavailable();
      locate.disabled = true;
      status.textContent = 'Finding your current location…';
      navigator.geolocation.getCurrentPosition(({ coords }) => {
        if (request !== locationRequest) return;
        choose(L.latLng(coords.latitude, coords.longitude));
        const accuracy = coords.accuracy > 0 ? 'Estimated accuracy is ' + Math.ceil(coords.accuracy) + ' m. ' : '';
        status.textContent = accuracy + 'Drag the pin to your stall if needed, then confirm to save it.';
      }, unavailable, { enableHighAccuracy: true, maximumAge: 0, timeout: 12000 });
    });

    function showInputs() {
      if (!latitude.value || !longitude.value || !latitude.validity.valid || !longitude.validity.valid) {
        marker.remove();
        if (!map.getZoom()) map.setView(city, 12);
        return;
      }
      const point = [latitude.valueAsNumber, longitude.valueAsNumber];
      map.setView(point, Math.max(16, map.getZoom() || 0));
      marker.setLatLng(point).addTo(map);
    }

    for (const input of [latitude, longitude]) {
      input.addEventListener('input', changed);
      input.addEventListener('change', showInputs);
    }
    map.on('click', event => choose(event.latlng));
    marker.on('dragstart', changed);
    marker.on('dragend', () => choose(marker.getLatLng()));
    showInputs();
  }

  function mapResults(results) {
    const container = document.querySelector('#vendor-map');
    const panel = container.parentElement;
    const summary = document.querySelector('#pin-summary');
    let map;
    const markers = L.featureGroup();
    return () => {
      markers.clearLayers();
      const buttons = results.querySelectorAll('.show-pin');
      panel.hidden = !buttons.length;
      if (!buttons.length) return;
      if (!map) {
        map = createMap(container);
        markers.addTo(map);
      }
      map.invalidateSize();
      const points = Array.from(buttons, button => [Number(button.dataset.latitude), Number(button.dataset.longitude)]);
      map.fitBounds(points, { padding: [45, 50], maxZoom: 16, animate: false });
      buttons.forEach((button, index) => {
        const card = button.closest('.public-stall');
        const title = card.querySelector('h3 a');
        const name = title.textContent.trim();
        const number = index + 1;
        const point = points[index];
        const marker = L.marker(point, { title: name, icon: pinIcon(number) }).addTo(markers);
        marker.getElement().setAttribute('aria-label', number + '. ' + name);
        const popup = document.createElement('div');
        const link = document.createElement('a');
        link.href = title.href;
        link.textContent = name;
        popup.append(link, card.querySelector('.directions').cloneNode(true));
        marker.bindPopup(popup);
        button.hidden = false;
        button.textContent = number + ' · Show on map';
        button.addEventListener('click', () => {
          container.scrollIntoView({ block: 'nearest' });
          map.setView(point, Math.max(16, map.getZoom()), { animate: false });
          marker.openPopup();
        });
      });
      const missing = results.querySelectorAll('.public-stall').length - buttons.length;
      summary.textContent = 'Showing ' + buttons.length + ' confirmed ' +
        (buttons.length === 1 ? 'pin' : 'pins') + ' on this page.' +
        (missing ? ' Stalls without pins appear only in the list.' : '');
    };
  }

  function nearbySearch(results, refreshMap) {
    const form = document.querySelector('.directory .filters');
    const radius = form.querySelector('#radius');
    const locate = form.querySelector('#locate');
    const status = form.querySelector('#location-status');
    form.querySelector('.nearby-tools').hidden = false;
    // Keep the origin in this page's memory only. Map tiles follow public stall pins.
    let origin;
    let request;

    function fallback(message) {
      origin = null;
      locate.disabled = false;
      locate.querySelector('span').textContent = 'Use my location';
      status.textContent = message + ' Choose an area and press Search.';
      form.querySelector('#area').focus();
    }

    async function search(page = 1, changePage = false) {
      request?.abort();
      const controller = new AbortController();
      request = controller;
      const params = new URLSearchParams(new FormData(form));
      params.set('latitude', origin.latitude);
      params.set('longitude', origin.longitude);
      params.set('radius', radius.value);
      params.set('page', page);
      status.textContent = 'Looking for nearby stalls…';
      try {
        const response = await fetch('/vendors/nearby', {
          method: 'POST', body: params, signal: controller.signal, credentials: 'omit', cache: 'no-store'
        });
        if (!response.ok) throw new Error('Search failed');
        const html = await response.text();
        if (controller.signal.aborted) return;
        results.innerHTML = html;
        refreshMap();
        status.textContent = 'Showing stalls with confirmed pins within ' + radius.value + ' km, nearest first.';
        if (changePage) results.scrollIntoView({ block: 'start' });
      } catch (error) {
        if (controller.signal.aborted) return;
        fallback('Nearby search failed. The previous results are still shown.');
      }
    }

    locate.addEventListener('click', () => {
      if (origin) {
        origin = null;
        request?.abort();
        form.requestSubmit();
        return;
      }
      if (!navigator.geolocation) return fallback('Location is unavailable.');
      locate.disabled = true;
      status.textContent = 'Waiting for location access…';
      navigator.geolocation.getCurrentPosition(({ coords }) => {
        origin = { latitude: coords.latitude.toFixed(7), longitude: coords.longitude.toFixed(7) };
        locate.disabled = false;
        locate.querySelector('span').textContent = 'Stop using location';
        search();
      }, error => fallback(error.code === 1 ? 'Location access denied.' : 'Location is unavailable.'),
      { timeout: 10000, maximumAge: 0 });
    });
    form.addEventListener('submit', event => {
      if (!origin) return;
      event.preventDefault();
      search();
    });
    radius.addEventListener('change', () => { if (origin) search(); });
    results.addEventListener('click', event => {
      const page = event.target.closest('[data-page]');
      if (origin && page) {
        event.preventDefault();
        search(Number(page.dataset.page), true);
      }
    });
    window.addEventListener('pagehide', () => {
      origin = null;
      request?.abort();
    });
    window.addEventListener('pageshow', event => {
      if (event.persisted && request) location.reload();
    });
  }

  const editor = document.querySelector('#pin-map');
  const results = document.querySelector('#vendor-results');
  if (editor && L) editPin(editor);
  if (results) {
    const refreshMap = L ? mapResults(results) : () => {};
    refreshMap();
    nearbySearch(results, refreshMap);
  }
})();
