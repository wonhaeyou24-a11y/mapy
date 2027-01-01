(function () {
  const { COLUMNS, HISTORY_COLUMNS, HISTORY_SHEET, GRADE_COLORS, NO_GRADE_COLOR,
    cleanRows, normalizeGrade, position, isDomestic, worldLink, parseRows, fromDesk, deskBookFromJson, 
    planRoute, planDays, packPlan, unpackPlan, naverRoutes, navLink, NAV_APPS, cleanAddress, readGeocode, backupHeader, readBackupHeader, mergeBackup, moveProject, ROAD_LIMIT, roadCost, toRoad, newProject, loadStore, photoKey, inProject,
    saveAll, deleteFacility, TRAVEL_COLUMNS, TYPE_COLORS, columnsFor, fromTravel, travelSheetRow,
    mergeImport, filterItems } = Facility;
  const STORE_KEY = 'facility-map-projects';
  const LEGACY_KEY = 'facility-map-rows';
  const $ = (id) => document.getElementById(id);
  document.addEventListener('gesturestart', (event) => event.preventDefault());

  const map = L.map('map').setView([36.6, 127.8], 7);
  // 지도를 멀리 볼수록 사진 썸네일을 작게 해서 다른 점을 덜 가린다 (크기는 style.css)
  const sizeThumbs = () => {
    const zoom = map.getZoom();
    map.getContainer().dataset.thumb = zoom >= 14 ? 'l' : zoom >= 12 ? 'm' : zoom >= 10 ? 's' : 'xs';
  };
  map.on('zoomend', sizeThumbs);
  sizeThumbs();
  const streetMap = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; OpenStreetMap',
  });
  // 위성지도(브이월드): PC 프로그램(localhost)은 프로그램이 대신 받아 주고,
  // 웹앱은 등록한 사이트 주소에서 직접 받는다. 웹앱의 키는 이 브라우저에만 저장한다.
  const isWeb = !['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  const KEY_KEY = 'facility-map-vworld-key';
  const webKey = () => localStorage.getItem(KEY_KEY) || '';
  const vworld = (layer) => {
    const tiles = L.tileLayer(`vworld/${layer}/{z}/{y}/{x}`, {
      minZoom: 6, maxZoom: 19, attribution: '&copy; 브이월드(국토교통부)',
    });
    if (isWeb) {
      tiles.getTileUrl = (c) => (webKey()
        ? `https://api.vworld.kr/req/wmts/1.0.0/${encodeURIComponent(webKey())}/`
          + `${layer === 'sat' ? 'Satellite' : 'Hybrid'}/${c.z}/${c.y}/${c.x}.${layer === 'sat' ? 'jpeg' : 'png'}`
        : 'data:,');
    }
    return tiles;
  };
  const satellite = vworld('sat');
  satellite.on('tileerror', () => {
    const { lat, lng } = map.getCenter().wrap();
    if (!isDomestic([lat, lng])) { say('위성지도는 국내만 나옵니다. 해외는 일반지도를 써 주세요.'); return; }
    say(isWeb ? '위성지도를 불러오지 못했습니다. [위성지도 설정]의 인증키를 확인해 주세요.'
      : '위성지도를 불러오지 못했습니다. 시설물지도 실행 창의 [위성지도 설정]을 확인해 주세요.');
  });
  const BASE_KEY = 'facility-map-base';
  const bases = { '일반지도': streetMap, '위성지도': L.layerGroup([satellite, vworld('hyb')]) };
  bases[localStorage.getItem(BASE_KEY) === '위성지도' ? '위성지도' : '일반지도'].addTo(map);
  L.control.layers(bases, null, { collapsed: false }).addTo(map);
  const fitAll = L.control({ position: 'topleft' });
  fitAll.onAdd = () => {
    const box = L.DomUtil.create('div', 'leaflet-bar');
    const link = L.DomUtil.create('a', 'fit-all', box);
    link.href = '#';
    link.textContent = '전체';
    link.title = '시설물 전체 보기';
    link.setAttribute('role', 'button');
    L.DomEvent.disableClickPropagation(box);
    L.DomEvent.on(link, 'click', (event) => { L.DomEvent.preventDefault(event); showAll(); });
    return box;
  };
  fitAll.addTo(map);
  let hereBox = null;
  const hereControl = L.control({ position: 'topleft' });
  hereControl.onAdd = () => {
    hereBox = L.DomUtil.create('div', 'leaflet-bar here-box');
    hereBox.hidden = true;
    const link = L.DomUtil.create('a', 'here', hereBox);
    link.href = '#';
    link.textContent = '◎';
    link.title = '내 위치';
    link.setAttribute('role', 'button');
    link.setAttribute('aria-label', '내 위치');
    L.DomEvent.disableClickPropagation(hereBox);
    L.DomEvent.on(link, 'click', (event) => {
      L.DomEvent.preventDefault(event);
      if (editing) placeHere(); else if (pickingStart) startHere();
    });
    return hereBox;
  };
  hereControl.addTo(map);
  const updateHere = () => { hereBox.hidden = !(editing || pickingStart); };
  // 휴대폰에서는 지도 출처 표시가 지도를 가려 화면 맨 아래로 옮긴다
  const narrow = window.matchMedia('(max-width: 700px)');
  const placeCredit = () => (narrow.matches ? $('map-credit')
    : map.getContainer().querySelector('.leaflet-bottom.leaflet-right'))
    .append(map.attributionControl.getContainer());
  narrow.addEventListener('change', placeCredit);
  placeCredit();
  map.attributionControl.setPrefix(false);
  map.on('baselayerchange', (event) => localStorage.setItem(BASE_KEY, event.name));
  const layer = L.layerGroup().addTo(map);

  // data: 화면에 보이는 프로젝트(가상 자료면 임시 객체). dirty: 엑셀로 내보내지 않은 수정이 있음
  const readJson = (key) => {
    try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
  };
  const store = loadStore(readJson(STORE_KEY), readJson(LEGACY_KEY));
  const current = () => store.projects.find((p) => p.id === store.currentId);
  let data = current();
  // 편집 중인 입력 화면. 다시 그려도 입력값이 남도록 values에 담아 둔다
  let form = null;
  let isSample = false;
  let parsed = parseRows([]);
  let selected = null;
  let editing = null;
  const markers = new Map();

  const START_KEY = 'facility-map-start';
  const DAY_COLORS = ['#1c5fb8', '#8e24aa', '#00796b', '#ad1457', '#5d4037', '#283593'];
  const routeLayer = L.layerGroup().addTo(map);
  const targets = new Set();
  let routeOpen = false;
  let pickingStart = false;
  let plan = null;
  let start = null;
  // 주소로 찾은 출발지. 브이월드 검색 결과는 저장할 수 없어 이번 실행에만 쓴다
  let startAddress = '';
  try {
    const saved = JSON.parse(localStorage.getItem(START_KEY));
    if (Array.isArray(saved)) start = position(...saved, true);
  } catch { /* 저장값이 깨졌으면 출발지 없음 */ }

  // 엑셀 값은 그대로 HTML에 넣지 않고 textContent로만 넣는다
  function el(tag, content, className) {
    const node = document.createElement(tag);
    if (content !== undefined) node.textContent = content;
    if (className) node.className = className;
    return node;
  }

  function button(label, onClick) {
    const node = el('button', label);
    node.type = 'button';
    node.addEventListener('click', onClick);
    return node;
  }

  function badge(grade, label) {
    const node = el('span', label || grade || '-', 'grade');
    node.style.background = GRADE_COLORS[grade] || NO_GRADE_COLOR;
    return node;
  }

  const travel = () => !isSample && data.kind === 'travel';
  const noun = () => (travel() ? '장소' : '시설물');
  const colorOf = (item) => (travel() ? TYPE_COLORS[item['종류']] : GRADE_COLORS[item['등급']]) || NO_GRADE_COLOR;
  // 목록·정보 창의 작은 표시: 시설물은 등급, 여행은 종류의 첫 글자
  function itemBadge(item) {
    const node = badge(item['등급'], travel() ? (item['종류'] || '-').slice(0, 1) : '');
    node.style.background = colorOf(item);
    return node;
  }

  function say(message) { $('status').textContent = message; }

  function save() {
    if (isSample) return true;
    keepStorage();
    updateBackupState();
    try { localStorage.setItem(STORE_KEY, JSON.stringify(store)); return true; }
    catch { say('브라우저에 저장하지 못했습니다. 엑셀로 내보내 두세요.'); return false; }
  }

  // ---- 자료 보호 ----
  // 브라우저가 공간이 모자라거나 오래 안 썼다고 자료를 지우지 않게 요청한다 (받아들일지는 브라우저가 정한다)
  let askedKeep = false;
  function keepStorage() {
    if (askedKeep || !isWeb || !store.projects.some((p) => p.rows.length)) return;
    askedKeep = true;
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(console.error);
  }

  const BACKUP_KEY = 'facility-map-backup-at';
  // 백업한 적이 없거나 7일이 지나면 설정 버튼에 빨간 점을 붙인다
  function updateBackupState() {
    const last = Date.parse(localStorage.getItem(BACKUP_KEY) || '');
    const days = Math.floor((Date.now() - last) / 86400000);
    const hasData = store.projects.some((p) => p.rows.length);
    $('backup-state').textContent = Number.isNaN(last) ? '아직 백업하지 않았습니다.'
      : `마지막 백업: ${new Date(last).toLocaleDateString('ko-KR')} (${days > 0 ? `${days}일 전` : '오늘'})`;
    $('backup-state').hidden = !hasData && Number.isNaN(last);
    $('backup-state').closest('.menu').querySelector('summary')
      .classList.toggle('due', hasData && !(days < 7));
  }

  // ---- 동선 저장: 앱을 새로 열어도 프로젝트별 일정과 체크가 남는다 ----
  const TRIP_KEY = 'facility-map-trips';
  // 저장해 둔 동선을 아직 되살리지 못한 동안에는 덮어쓰지 않는다
  let pendingTrip = null;

  function saveTrip() {
    if (isSample || pendingTrip) return;
    const trips = readJson(TRIP_KEY) || {};
    if (!targets.size && !plan && !routeOpen) delete trips[data.id];
    else {
      trips[data.id] = {
        targets: [...targets].map((i) => i['시설물명']),
        open: routeOpen,
        day: activeDay,
        perDay: $('per-day').value,
        returnHome: $('return-home').checked,
        start: startAddress ? { address: startAddress } : start,
        road: !!(planContext && planContext.road),
        plan: plan && packPlan(plan, !!startAddress),
      };
    }
    try { localStorage.setItem(TRIP_KEY, JSON.stringify(trips)); }
    catch {
      // 공간이 모자라면 도로선은 빼고 저장한다
      for (const trip of Object.values(trips)) for (const day of trip.plan || []) delete day.line;
      try { localStorage.setItem(TRIP_KEY, JSON.stringify(trips)); }
      catch (error) { console.error(error); }
    }
  }

  async function restoreTrip() {
    const trip = pendingTrip;
    if (!trip) return;
    const names = new Set([...trip.targets, ...(trip.plan || []).flatMap((day) => day.stops.map((s) => s.name))]);
    // 주소로 찾는 중인 곳이 있으면 다 찾은 뒤에 다시 온다
    if (parsed.items.some((i) => names.has(i['시설물명']) && !i.position && cleanAddress(i['주소'])
      && geoCache.get(cleanAddress(i['주소'])) === undefined)) return;

    let from = null;
    let address = '';
    if (Array.isArray(trip.start)) from = position(...trip.start, true);
    else if (trip.start && trip.start.address) {
      address = trip.start.address;
      try { from = geoCache.get(address) || await geocode(address); }
      catch (error) { console.error(error); return; }
      if (pendingTrip !== trip) return;
      if (from) geoCache.set(address, from);
    }
    pendingTrip = null;
    for (const item of parsed.items) if (item.position && trip.targets.includes(item['시설물명'])) targets.add(item);
    $('per-day').value = trip.perDay;
    $('return-home').checked = trip.returnHome;
    plan = trip.plan && from ? unpackPlan(trip.plan, parsed.items, from, trip.returnHome) : null;
    if (plan) {
      start = from;
      startAddress = address;
      planContext = { from, road: trip.road, cost: undefined,
        options: { perDay: Number(trip.perDay), returnHome: trip.returnHome } };
      activeDay = trip.day < plan.length ? trip.day : -1;
    }
    if (trip.open && !selected && !form) routeOpen = true;
    render(false);
    renderRoute();
    if (plan && routeOpen) drawRoute(true);

    // 저장하지 않은 도로선은 다시 받는다. 인터넷이 없으면 점선으로 둔다
    if (!plan || !trip.road || plan.every((day) => day.line)) return;
    const token = planToken;
    const copy = plan.map((day) => ({ ...day, stops: day.stops.map((stop) => ({ ...stop })) }));
    try {
      const next = await toRoad(copy, from, trip.returnHome, roadGet);
      if (token !== planToken) return;
      plan = next;
      renderRoute();
      if (routeOpen) drawRoute(false);
    } catch (error) { console.error(error); }
  }

  function fillProjects() {
    const options = store.projects.map((p) => new Option(p.name, p.id));
    if (isSample) options.push(new Option('가상 자료 (저장 안 됨)', 'sample'));
    $('project').replaceChildren(...options);
    $('project').value = isSample ? 'sample' : store.currentId;
    $('project-rename').disabled = isSample;
    $('project-delete').disabled = isSample || store.projects.length < 2;
  }

  // 다른 자료로 바꿀 때: 필터와 선택을 초기화한다
  function show(next, sample) {
    stopEditing();
    form = null;
    data = next;
    isSample = sample;
    geoError = '';
    selected = null;
    targets.clear();
    plan = null;
    planContext = null;
    planToken++;
    activeDay = -1;
    onList = false;
    pickingStart = false;
    $('search').hidden = true;
    $('search').value = '';
    $('search-toggle').setAttribute('aria-expanded', false);
    document.querySelector('main').classList.remove('searching');
    // 여행에서 정한 해외 출발지는 시설물 조사에 쓰지 않는다
    if (start && !travel() && !position(...start)) { start = null; startAddress = ''; }
    pendingTrip = sample ? null : (readJson(TRIP_KEY) || {})[next.id] || null;
    parsed = parseRows(data.rows, data.history, travel());
    $('add-facility').textContent = `+ ${noun()} 추가`;
    $('route').setAttribute('aria-label', travel() ? '여행 동선' : '조사 동선');
    $('route').querySelector('h2').textContent = travel() ? '여행 동선' : '조사 동선';
    $('route-toggle').querySelector('span').textContent = travel() ? '여행 ' : '조사 ';
    fillProjects();
    render(true);
    renderDetail();
    renderRoute();
    restoreTrip();
  }

  // 편집한 뒤: 필터는 두고 다시 읽어 row의 시설물을 선택한다
  function refresh(row) {
    const chosen = new Set([...targets].map((i) => i.row));
    parsed = parseRows(data.rows, data.history, travel());
    geoError = '';
    placeByAddress();
    targets.clear();
    for (const item of parsed.items) if (chosen.has(item.row) && item.position) targets.add(item);
    const keep = plan && plan.every((day) => day.stops.every((stop) => {
      const next = parsed.items.find((i) => i.row === stop.item.row);
      if (!next || !next.position || next.position.join() !== stop.item.position.join()) return false;
      stop.item = next;
      return true;
    }));
    if (!keep) plan = null;
    selected = parsed.items.find((i) => i.row === row) || null;
    const stored = save();
    render(false);
    renderRoute();
    renderDetail();
    if (!stored) say('브라우저에 저장하지 못했습니다. 엑셀로 내보내 두세요.');
  }

  // 입력하던 내용이 있으면 버려도 되는지 묻는다
  function leaveForm() {
    if (form && form.changed && !confirm('저장하지 않은 입력이 있습니다. 버릴까요?')) return false;
    if (form) clearDraft();
    form = null;
    stopEditing();
    return true;
  }

  // ---- 주소로 위치 찾기 ----
  // 브이월드는 결과를 저장하지 못하게 하므로, 화면을 열 때마다 찾고 메모리에만 둔다
  const geoCache = new Map();
  let locating = false;
  let geoError = '';

  function jsonp(url) {
    return new Promise((resolve, reject) => {
      const name = `vworld_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
      const script = document.createElement('script');
      let timer = 0;
      const done = () => { clearTimeout(timer); delete window[name]; script.remove(); };
      const fail = () => { done(); reject(new Error('브이월드에 연결하지 못했습니다.')); };
      window[name] = (body) => { done(); resolve(body); };
      script.onerror = fail;
      timer = setTimeout(fail, 15000);
      script.src = `${url}&callback=${name}`;
      document.head.append(script);
    });
  }

  async function geocode(address) {
    const noKey = '위성지도 설정에서 인증키를 넣어 주세요.';
    for (const type of ['ROAD', 'PARCEL']) {
      const query = `type=${type}&address=${encodeURIComponent(address)}`;
      let body;
      if (isWeb) {
        if (!webKey()) throw new Error(noKey);
        body = await jsonp('https://api.vworld.kr/req/address?service=address&request=getcoord&format=json'
          + `&crs=epsg:4326&key=${encodeURIComponent(webKey())}&${query}`);
      } else {
        const response = await fetch(`vworld/geo?${query}`, { signal: AbortSignal.timeout(15000) })
          .catch(() => { throw new Error('주소 검색에 연결하지 못했습니다. 시설물지도 프로그램이 켜져 있는지, 인터넷이 되는지 확인해 주세요.'); });
        if (response.status === 503) throw new Error(noKey);
        if (!response.ok) throw new Error('브이월드에 연결하지 못했습니다.');
        body = await response.json();
      }
      const found = readGeocode(body);
      if (found) return found;
    }
    return null;
  }

  function placeByAddress() {
    const wanted = new Set();
    for (const item of parsed.items) {
      const address = cleanAddress(item['주소']);
      if (item.position || !address) continue;
      const found = geoCache.get(address);
      if (found) { item.position = found; item.byAddress = true; }
      else if (found === undefined) wanted.add(address);
    }
    if (wanted.size && !locating && !geoError) locate([...wanted]);
  }

  async function locate(addresses) {
    locating = true;
    try {
      for (const address of addresses) geoCache.set(address, await geocode(address));
    } catch (error) {
      console.error(error);
      geoError = error.message;
    }
    locating = false;
    render(!selected && !form && !routeOpen);
    if (!form) renderDetail();
    restoreTrip();
  }

  // ---- 시설물 검색: 돋보기를 눌렀을 때만 ----
  const searching = () => !$('search').hidden;
  const listItems = () => (searching() && $('search').value.trim()
    ? filterItems(parsed.items, { query: $('search').value }) : parsed.items);
  function setSearch(open) {
    if (searching() === open) return;
    $('search').hidden = !open;
    $('search').value = '';
    $('search-toggle').setAttribute('aria-expanded', open);
    // 휴대폰은 자판이 올라와도 결과가 보이게 지도를 잠시 접는다
    document.querySelector('main').classList.toggle('searching', open);
    render(false);
    map.invalidateSize();
    if (open) $('search').focus();
  }
  $('search-toggle').addEventListener('click', () => {
    if (!searching()) {
      if (!leaveForm()) return;
      if (selected) { selected = null; renderDetail(); }
    }
    setSearch(!searching());
  });
  $('search').addEventListener('input', () => render(false));
  $('search').addEventListener('keydown', (event) => { if (event.key === 'Enter') event.target.blur(); });

  // 동선 화면에서는 줄을 눌러 체크한다 (일정이 있으면 동선을 둔 채 정보를 본다)
  function tapRow(item) {
    if (!routeOpen) { setSearch(false); select(item, true); return; }
    if (plan) { peek(item); return; }
    if (!item.position) { toast('위치가 없어 동선에 넣을 수 없습니다.'); return; }
    if (!mayDrop()) return;
    if (targets.has(item)) targets.delete(item); else targets.add(item);
    render(false);
    dropPlan();
  }

  // 동선용 전체 선택: 목록에 보이고 위치가 있는 곳
  const selectable = () => listItems().filter((i) => i.position);

  function updateSelectAll() {
    const list = selectable();
    const count = list.filter((i) => targets.has(i)).length;
    $('select-all-row').hidden = !routeOpen;
    $('select-all').checked = count > 0 && count === list.length;
    $('select-all').indeterminate = count > 0 && count < list.length;
    $('select-all').disabled = !list.length;
  }

  $('select-all').addEventListener('change', (event) => {
    if (!mayDrop()) { updateSelectAll(); return; }
    for (const item of selectable()) {
      if (event.target.checked) targets.add(item); else targets.delete(item);
    }
    render(false);
    dropPlan();
  });

  function showAll() {
    // 일정이 나와 있으면 전체 일차의 동선을 보여 준다
    if (routeOpen && plan) { showDay(-1, true); return; }
    const points = parsed.items.filter((i) => i.position).map((i) => i.position);
    if (!points.length) { say('지도에 표시할 시설물이 없습니다.'); return; }
    map.fitBounds(points, { padding: [40, 40], maxZoom: 14 });
  }

  function render(fit) {
    placeByAddress();
    updateSelectAll();
    loadPhotoIndex();
    $('list').replaceChildren();

    // 목록은 검색어에 맞는 곳만, 지도는 모두
    const listed = new Set(listItems());
    const points = [];
    const used = new Set();
    for (const item of parsed.items) {
      const li = el('li');
      li.classList.toggle('selected', item === selected);
      const info = el('div');
      info.append(el('div', item['시설물명']));
      info.append(el('small', item.position ? item['주소']
        : `${badPosition(item) ? '좌표 확인 필요' : '위치 없음'} · ${item['주소']}`));
      if (routeOpen) {
        const check = el('input');
        check.type = 'checkbox';
        check.checked = targets.has(item);
        check.disabled = !item.position;
        check.setAttribute('aria-label', `${item['시설물명']} 방문 대상`);
        check.addEventListener('click', (event) => event.stopPropagation());
        check.addEventListener('change', () => {
          if (!mayDrop()) { check.checked = !check.checked; return; }
          if (check.checked) targets.add(item); else targets.delete(item);
          updateSelectAll();
          dropPlan();
        });
        li.append(check);
      }
      li.append(itemBadge(item), info);
      li.addEventListener('click', () => tapRow(item));
      if (listed.has(item)) $('list').append(li);

      if (!item.position) continue;
      points.push(item.position);
      used.add(item.row);
      const on = item === selected;
      const sig = [item['시설물명'], item.position.join(), colorOf(item), on].join('|');
      let marker = markers.get(item.row);
      if (marker && marker.sig !== sig) { layer.removeLayer(marker); marker = null; }
      if (!marker) {
        const size = on ? 30 : 22;
        const dot = el('div', undefined, on ? 'dot on' : 'dot');
        dot.style.setProperty('--c', colorOf(item));
        const made = L.marker(item.position, {
          icon: L.divIcon({ className: '', html: dot, iconSize: [size, size], tooltipAnchor: [size / 2, 0] }),
          // 점 위를 눌러도 지도 클릭(출발지 지정 등)이 되게 한다
          bubblingMouseEvents: true, zIndexOffset: on ? 400 : 0,
        }).on('click', () => select(made.item, false)).addTo(layer);
        made.sig = sig;
        markers.set(item.row, made);
        marker = made;
      }
      marker.item = item;
      marker.chosen = on;
    }
    for (const [row, marker] of markers) {
      if (!used.has(row)) { layer.removeLayer(marker); markers.delete(row); }
    }
    if (fit && points.length) map.fitBounds(points, { padding: [40, 40], maxZoom: 14 });
    updateTags();

    // 휴대폰에서는 한 줄만 보이므로 확인할 것을 앞에 둔다
    const total = parsed.items.length;
    const missing = total - points.length;
    const byAddress = parsed.items.filter((i) => i.byAddress).length;
    const bad = parsed.items.filter(badPosition).length;
    const notes = [];
    if (locating) notes.push('주소로 위치를 찾는 중…');
    else if (geoError && missing) notes.push(`주소 검색 실패(눌러서 다시 시도): ${geoError}`);
    if (missing) notes.push(`위치 없음 ${missing}곳`);
    if (bad) notes.push(`좌표가 범위를 벗어난 ${bad}곳`);
    if (parsed.skipped) notes.push(`시설물명이 없어 제외한 행 ${parsed.skipped}개`);
    if (parsed.duplicates.length) notes.push(`이름이 겹치는 시설 ${parsed.duplicates.length}건(이력이 섞일 수 있음)`);
    notes.push(`전체 ${total}곳, 지도 표시 ${points.length}곳${byAddress ? ` (주소로 찾은 ${byAddress}곳)` : ''}`);
    if (isSample) notes.push('가상 자료(저장 안 됨)');
    else if (data.dirty) notes.push('엑셀로 내보내지 않은 수정이 있음');
    say(total || parsed.skipped ? notes.join(' · ') : '자료를 올려 주세요.');
  }

  // 좌표를 적었는데 범위를 벗어난 곳 (위도·경도가 뒤바뀐 경우가 많다)
  const badPosition = (item) => !!(item['위도'] || item['경도']) && !position(item['위도'], item['경도'], travel());

  // 상단 안내는 누르면 전부 펼친다. 주소 검색이 실패했으면 다시 찾는다
  $('status').addEventListener('click', () => {
    $('status').classList.toggle('open');
    map.invalidateSize();
    retryAddress();
  });
  function retryAddress() {
    if (!geoError || locating) return;
    geoError = '';
    render(false);
  }
  window.addEventListener('online', retryAddress);

  // ---- 이름표: 화면 안에 너무 많으면 고른 곳만 (이름표를 전부 그리면 누를 때마다 멈춘다) ----
  const TAG_LIMIT = 60;
  function updateTags() {
    if (!map.hasLayer(layer) || !markers.size) return;
    const bounds = map.getBounds().pad(0.1);
    const inside = [...markers.values()].filter((m) => bounds.contains(m.getLatLng()));
    const tagged = new Set(inside.length > TAG_LIMIT ? inside.filter((m) => m.chosen) : inside);
    for (const marker of markers.values()) {
      if (!tagged.has(marker)) { if (marker.getTooltip()) marker.unbindTooltip(); continue; }
      if (!marker.getTooltip()) { nameTag(marker, marker.item); continue; }
      // 사진이 바뀐 곳만 이름표를 다시 만든다
      photoIndex.then((index) => {
        if (!marker.getTooltip() || marker.photoSig === photoSig(index.get(photoName(marker.item)))) return;
        marker.unbindTooltip();
        nameTag(marker, marker.item);
      });
    }
  }
  map.on('moveend', updateTags);
  const photoSig = (photos) => (photos ? `${photos[photos.length - 1].id}:${photos.length}` : '');

  // 작은 사진: 원본(1600px)을 지도와 목록에 그대로 올리면 메모리를 많이 쓴다
  const thumbs = new Map();
  let thumbQueue = Promise.resolve();
  function thumbUrl(photo) {
    if (!thumbs.has(photo.id)) {
      // 한 장씩 만들어 큰 사진을 한꺼번에 펼치지 않는다
      const made = thumbQueue.then(async () => {
        const bitmap = await createImageBitmap(photo.blob);
        const scale = Math.min(1, 240 / Math.max(bitmap.width, bitmap.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(bitmap.width * scale);
        canvas.height = Math.round(bitmap.height * scale);
        canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        bitmap.close();
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.8));
        return URL.createObjectURL(blob);
      }).catch((error) => { console.error(error); return URL.createObjectURL(photo.blob); });
      thumbQueue = made;
      thumbs.set(photo.id, made);
    }
    return thumbs.get(photo.id);
  }

  // ---- 지도 이름표의 현장사진 ----
  const photoName = (item) => (isSample ? item['시설물명'] : photoKey(data.id, item['시설물명']));
  let photoIndex = Promise.resolve(new Map());

  // 시설물별 사진 목록(오래된 것부터). 지도를 다시 그릴 때마다 새로 읽는다
  function loadPhotoIndex() {
    photoIndex = Photos.every(isSample).then((photos) => {
      const index = new Map();
      for (const photo of [...photos].sort((a, b) => a.addedAt.localeCompare(b.addedAt))) {
        if (!index.has(photo.facility)) index.set(photo.facility, []);
        index.get(photo.facility).push(photo);
      }
      return index;
    }).catch((error) => { console.error(error); return new Map(); });
  }

  // 위치점 옆에 시설물명, 점 위에 가장 최근 사진을 붙인다. 사진을 누르면 크게 본다
  function nameTag(marker, item, options) {
    const tag = el('span', undefined, 'tag');
    tag.append(el('span', item['시설물명'], 'tag-name'));
    marker.bindTooltip(tag, { permanent: true, direction: 'right', className: 'name-label', interactive: true,
      ...options });
    const key = photoName(item);
    photoIndex.then((index) => {
      const photos = index.get(key);
      marker.photoSig = photoSig(photos);
      // 이름표를 지웠다 다시 만든 경우 예전 것에는 붙이지 않는다
      if (!photos || !tag.isConnected && marker.getTooltip()?.getContent() !== tag) return;
      const latest = photos[photos.length - 1];
      const thumb = el('span', undefined, 'thumb');
      const img = el('img');
      thumbUrl(latest).then((url) => { img.src = url; });
      img.alt = `${item['시설물명']} 사진 크게 보기`;
      img.addEventListener('load', () => { if (marker.getTooltip()) marker.getTooltip().update(); });
      thumb.append(img);
      if (photos.length > 1) thumb.append(el('b', String(photos.length)));
      // 점을 누른 것으로 처리되지 않게 한다
      // 위치점 바로 위 가운데에 놓는다. 이름표는 점 오른쪽에서 시작하므로 그만큼 왼쪽으로 옮긴다
      const { iconSize } = marker.options.icon.options;
      const radius = iconSize ? iconSize[0] / 2 : 12; // 동선의 번호 핀은 크기를 따로 두지 않는다
      thumb.style.left = `${-(iconSize ? radius + 6 : 22)}px`;
      thumb.style.bottom = `calc(50% + ${radius + 8}px)`;
      L.DomEvent.disableClickPropagation(thumb);
      thumb.addEventListener('click', () => openViewer(photos, photos.length - 1, item['시설물명']));
      tag.append(thumb);
    });
    return marker;
  }

  let viewer = null;
  function showPhoto(step) {
    const { photos, name } = viewer;
    viewer.at = (viewer.at + step + photos.length) % photos.length;
    const photo = photos[viewer.at];
    URL.revokeObjectURL(viewer.url);
    viewer.url = URL.createObjectURL(photo.blob);
    $('viewer-image').src = viewer.url;
    $('viewer-image').alt = `${name} 현장사진`;
    $('viewer-caption').textContent = `${name} · ${photo.addedAt.slice(0, 10)} (${viewer.at + 1}/${photos.length})`;
    for (const id of ['viewer-prev', 'viewer-next']) $(id).hidden = photos.length < 2;
  }
  function openViewer(photos, at, name) {
    viewer = { photos, at, name, url: '' };
    showPhoto(0);
    fitViewer();
    $('viewer').showModal();
  }
  // 휴대폰의 주소·도구 막대를 뺀 실제 보이는 높이에 맞춰 아래 버튼이 화면 밖으로 나가지 않게 한다
  const fitViewer = () => {
    const view = window.visualViewport;
    $('viewer').style.height = view ? `${view.height}px` : '';
  };
  if (window.visualViewport) window.visualViewport.addEventListener('resize', fitViewer);
  $('viewer-prev').addEventListener('click', () => showPhoto(-1));
  $('viewer-next').addEventListener('click', () => showPhoto(1));
  $('viewer-close').addEventListener('click', () => $('viewer').close());
  // 사진 바깥의 어두운 곳을 눌러도 닫는다. 옆으로 밀면 다음 사진
  $('viewer').addEventListener('click', (event) => {
    if (event.target === $('viewer') || event.target.id === 'viewer-stage') $('viewer').close();
  });
  let swipeFrom = null;
  $('viewer-stage').addEventListener('touchstart', (event) => {
    swipeFrom = event.touches.length === 1 ? event.touches[0].clientX : null;
  }, { passive: true });
  $('viewer-stage').addEventListener('touchend', (event) => {
    const dx = swipeFrom === null ? 0 : event.changedTouches[0].clientX - swipeFrom;
    if (Math.abs(dx) > 50 && viewer.photos.length > 1) showPhoto(dx < 0 ? 1 : -1);
  });

  function select(item, move) {
    if (!leaveForm()) return;
    stopEditing();
    selected = item;
    routeOpen = false;
    pickingStart = false;
    render(false);
    renderRoute();
    renderDetail();
    if (move && item.position) map.setView(item.position, Math.max(map.getZoom(), 14));
  }

  function table(rows) {
    const node = el('table');
    for (const [name, value] of rows) {
      const tr = el('tr');
      tr.append(el('th', name), el('td', value));
      node.append(tr);
    }
    return node;
  }

  function closeDetail() {
    if (!leaveForm()) return;
    stopEditing();
    selected = null;
    render(false);
    renderDetail();
    if (routeOpen && plan) {
      drawRoute(false);
      touched = false;
      $('days').scrollLeft = cardScroll;
    }
  }

  // ---- 입력 임시 저장: 새로고침하거나 앱이 닫혀도 입력하던 내용을 이어 간다 ----
  const DRAFT_KEY = 'facility-map-draft';
  function saveDraft() {
    if (!form || !form.changed || isSample) return;
    const row = form.row ? String(form.row['시설물명'] || '') : null;
    const entries = form.entries.map(({ record, values, changed, removed }) =>
      ({ at: record ? data.history.indexOf(record) : -1, values, changed, removed }));
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({ project: data.id, row, values: form.values, entries }));
    } catch (error) { console.error(error); }
  }
  function clearDraft() {
    if (!isSample) localStorage.removeItem(DRAFT_KEY);
  }
  function restoreDraft() {
    const draft = readJson(DRAFT_KEY);
    if (!draft || draft.project !== data.id) return;
    const item = draft.row === null ? null : parsed.items.find((i) => i['시설물명'] === draft.row);
    if (item === undefined
      || !confirm(`저장하지 않은 입력('${draft.values['시설물명'] || `새 ${noun()}`}')이 있습니다. 이어서 입력할까요?`)) {
      clearDraft();
      return;
    }
    routeOpen = false;
    selected = item;
    render(false);
    renderRoute();
    openForm(item);
    form.values = draft.values;
    form.entries = draft.entries.map(({ at, values, changed, removed }) =>
      ({ record: at >= 0 ? data.history[at] || null : null, values, changed, removed }));
    form.changed = true;
    saveDraft();
    renderDetail();
  }
  window.addEventListener('beforeunload', (event) => {
    if (form && form.changed) { event.preventDefault(); event.returnValue = ''; }
  });

  // ---- 뒤로가기: 앱을 나가지 않고 맨 위에 열린 것부터 닫는다 ----
  let guarded = false;
  const opened = () => !!(document.querySelector('dialog[open]') || form || selected || routeOpen || pickingStart
    || searching()
    || menus.some((m) => m.open));
  function guard() {
    if (guarded || !opened()) return;
    history.pushState({ layer: true }, '');
    guarded = true;
  }
  function closeTop() {
    const dialog = [...document.querySelectorAll('dialog[open]')].pop();
    if (dialog) dialog.close();
    else if (menus.some((m) => m.open)) closeMenus();
    else if (form) { if (leaveForm()) renderDetail(); }
    else if (pickingStart) { pickingStart = false; renderRoute(); }
    else if (selected) closeDetail();
    else if (searching()) setSearch(false);
    else if (routeOpen) $('route-toggle').click();
  }
  window.addEventListener('popstate', () => {
    if (!guarded) return;
    guarded = false;
    // 닫을 것이 없으면(화면의 닫기로 이미 닫음) 그대로 뒤로 간다
    if (!opened()) { history.back(); return; }
    closeTop();
    guard();
  });
  document.addEventListener('click', () => setTimeout(guard, 0), true);

  // item이 없으면 새 시설물. 시설물과 이력을 한 화면에서 고친다
  function openForm(item) {
    if (!leaveForm()) return;
    stopEditing();
    form = {
      row: item ? item.row : null,
      values: item ? Object.fromEntries(columnsFor(data).map((c) => [c, item[c]])) : {},
      entries: (item ? item.history : []).map((record) => ({
        record: record.source, changed: false, removed: false,
        values: { ...record, '등급': normalizeGrade(record['등급']) },
      })),
      changed: false,
      error: '',
    };
    renderDetail();
    $('detail').scrollTop = 0;
  }

  function cancelForm() {
    clearDraft();
    form = null;
    stopEditing();
    renderDetail();
  }

  const FIELD_OPTIONS = { '종류': ['옹벽', '절토사면'], '조사상태': ['예정', '완료'],
    '점검종류': ['정밀안전점검', '성능평가', '정기안전점검'] };
  const LONG_FIELDS = ['주요손상', '비고', '메모'];

  const WIDE_FIELDS = ['시설물명', '주소', '주요손상', '비고', '메모', '한줄평'];
  // 기본·제원 칸은 6등분 격자에 놓아 스크롤 없이 한눈에 보이게 한다 (값은 차지하는 칸 수)
  const SPANS = { '시설물명': 4, '종류': 2, '주소': 4, '위도': 3, '경도': 3, '등급': 2, '조사상태': 2, '관리주체': 2,
    '형식': 2, '준공연도': 2, '최근점검일': 2, '연장(m)': 3, '높이(m)': 3,
    '메모': 6, '영업시간': 3, '예상비용': 3, '방문일': 3, '별점': 3, '한줄평': 6 };
  const TRAVEL_PAGES = [
    ['기본', ['시설물명', '종류', '주소', '위도', '경도']],
    ['정보', ['메모', '영업시간', '예상비용']],
    ['방문 기록', ['방문일', '별점', '한줄평']],
  ];
  // 수정 화면의 칸 구성 (저장·엑셀 순서는 COLUMNS 그대로). 마지막 칸은 점검 이력
  const FORM_PAGES = [
    ['기본', ['시설물명', '종류', '주소', '위도', '경도']],
    ['제원', ['등급', '조사상태', '관리주체', '형식', '준공연도', '최근점검일', '연장(m)', '높이(m)']],
    ['이력', []],
  ];

  // 기본 항목 + 자료에 이미 있는 값. 엑셀에서 온 다른 값도 고를 수 있다
  function choices(name, value) {
    if (name === '별점') return ['5', '4', '3', '2', '1'];
    if (name === '종류' && travel()) {
      return [...new Set([...Object.keys(TYPE_COLORS), ...data.rows.map((r) => r[name]), value].filter(Boolean))];
    }
    if (name === '등급') return Object.keys(GRADE_COLORS);
    // 점검종류는 정해 둔 것만 고른다. 예전에 적힌 다른 종류는 그 이력에서만 그대로 보인다
    const used = name === '점검종류' ? [] : data.rows.map((r) => r[name]);
    return [...new Set([...FIELD_OPTIONS[name], ...used, value].filter(Boolean))];
  }

  function field(name, values, onChange) {
    const label = el('label', name === '시설물명' && travel() ? '장소명' : name);
    let input;
    if (WIDE_FIELDS.includes(name)) label.className = 'wide';
    if (name === '등급' || name === '별점' || FIELD_OPTIONS[name]) {
      input = el('select');
      input.append(new Option(name === '등급' ? '없음' : '선택', ''),
        ...choices(name, values[name]).map((v) => new Option(v, v)));
    } else {
      input = el(LONG_FIELDS.includes(name) ? 'textarea' : 'input');
      if (input.tagName === 'TEXTAREA') input.rows = 2;
    }
    if (['점검일', '최근점검일', '방문일'].includes(name)) input.placeholder = '2026-05-12';
    input.name = name;
    input.value = values[name] || '';
    input.addEventListener('input', () => {
      values[name] = input.value;
      form.changed = true;
      if (onChange) onChange();
      saveDraft();
    });
    label.append(input);
    return label;
  }

  function historyFields(entry) {
    const box = el('fieldset');
    box.classList.toggle('removed', entry.removed);
    box.setAttribute('aria-label', '전차 점검 이력');
    if (entry.removed) {
      box.append(el('p', '저장하면 삭제됩니다.'), button('삭제 취소', () => {
        entry.removed = false;
        saveDraft();
        renderDetail();
      }));
      return box;
    }
    const grid = el('div', undefined, 'grid past');
    for (const name of HISTORY_COLUMNS.slice(1)) {
      const label = field(name, entry.values, () => { entry.changed = true; });
      if (name === '비고') label.querySelector('textarea').rows = 1;
      grid.append(label);
    }
    box.append(grid);
    const del = button('이 이력 삭제', () => {
      entry.removed = true;
      form.changed = true;
      saveDraft();
      renderDetail();
    });
    del.className = 'danger';
    if (entry.record) box.append(del);
    return box;
  }

  // 주소로 찾은 곳을 위치로 넣는다. 근처일 수 있어 지도를 눌러 고친다 (저장해야 남고, 취소하면 이전 위치)
  // pickOnFail: '위치 지정'에서 부른 경우, 못 찾아도 지도에서 바로 지정할 수 있게 한다
  async function searchAddress(pickOnFail) {
    const target = form;
    const fail = (note) => {
      if (form === target && pickOnFail === true && !editing) startEditing();
      show(note);
    };
    const address = cleanAddress(target.values['주소']);
    const show = (note) => { if (form === target) { form.note = note; renderDetail(); } };
    if (!address) { show('주소를 먼저 입력해 주세요.'); return; }
    show('주소를 찾는 중입니다…');
    try {
      const found = geoCache.get(address) || await geocode(address);
      geoCache.set(address, found);
      if (form !== target) return;
      if (!found) { fail('주소를 찾지 못했습니다. 지도를 눌러 지정할 수 있습니다.'); return; }
      stopEditing();
      startEditing(found);
      setPosition({ lat: found[0], lng: found[1] });
      show('주소 위치를 넣었습니다. 정확한 지점을 지도에서 누르거나 핀을 끌어 고친 뒤 저장하세요.');
    } catch (error) {
      console.error(error);
      fail(`주소 검색 실패: ${error.message}`);
    }
  }

  // 탭과 좌우로 넘기는 칸. state에 보던 칸(page)과 칸별 높이(tops)를 담아 다시 그려도 유지한다.
  // restore()는 화면에 붙인 뒤에 부른다
  function pager(box, titles, state) {
    state.page = state.page || 0;
    state.tops = state.tops || [];
    const tabs = el('div', undefined, 'form-tabs');
    tabs.setAttribute('role', 'tablist');
    const strip = el('div', undefined, 'pages');
    box.append(tabs, strip);
    const mark = () => [...tabs.children].forEach((tab, i) => tab.setAttribute('aria-selected', i === state.page));
    const left = (i) => strip.children[i].offsetLeft - strip.children[0].offsetLeft;
    const pages = titles.map((title, index) => {
      const tab = button(title, () => {
        state.page = index;
        mark();
        strip.scrollTo({ left: left(index), behavior: 'smooth' });
      });
      tab.setAttribute('role', 'tab');
      tabs.append(tab);
      const page = el('div', undefined, 'page');
      page.addEventListener('scroll', () => { state.tops[index] = page.scrollTop; });
      strip.append(page);
      return page;
    });
    const restore = () => {
      strip.scrollLeft = left(state.page);
      pages.forEach((page, i) => { page.scrollTop = state.tops[i] || 0; });
      mark();
      // 옆으로 밀어 넘기면 위의 탭도 따라간다
      let timer = 0;
      strip.addEventListener('scroll', () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          if (!strip.clientWidth) return;
          state.page = Math.max(0, Math.min(pages.length - 1, Math.round(strip.scrollLeft / left(1))));
          mark();
        }, 120);
      });
    };
    return { pages, tabs, restore };
  }

  // 정보 창에서 보던 칸. 다른 시설물을 열면 처음 칸부터
  let view = { item: null };

  function renderView(panel, item) {
    if (view.item !== item) view = { item };
    const head = el('div', undefined, 'detail-head');
    head.append(itemBadge(item), el('h2', item['시설물명']),
      button('전체 수정', () => openForm(item)), button('닫기', closeDetail));
    panel.append(head);
    const { pages: [info, photos, past], restore } = pager(panel,
      travel() ? ['정보', '사진'] : ['정보', '사진', `이력 ${item.history.length}`], view);

    const facts = table(columnsFor(data)
      .filter((c) => !['시설물명', '주소', '위도', '경도', '등급'].includes(c) && item[c])
      .map((c) => [c, item[c]]));
    facts.className = 'facts';
    for (const tr of facts.children) {
      if (LONG_FIELDS.includes(tr.firstChild.textContent)) tr.className = 'wide';
    }
    info.append(facts);

    let where = '좌표가 없습니다.';
    if (item.byAddress) where = '주소로 찾은 위치입니다. (좌표는 저장하지 않습니다)';
    else if (item.position) where = item.position.map((n) => n.toFixed(6)).join(', ');
    else if (geoCache.get(cleanAddress(item['주소'])) === null) {
      where = '주소로 위치를 찾지 못했습니다. 주소를 확인하거나 지도에서 지정해 주세요.';
    }
    if (badPosition(item)) {
      where = `적힌 좌표(${item['위도'] || '빈 칸'}, ${item['경도'] || '빈 칸'})가 범위를 벗어났습니다. `
        + `위도와 경도가 뒤바뀌지 않았는지 확인해 주세요.${item.byAddress ? ' 지금은 주소로 찾은 위치입니다.' : ''}`;
    }
    const place = el('div', undefined, 'place');
    const text = el('div');
    if (item['주소']) text.append(el('p', item['주소'], 'address'));
    text.append(el('p', where, 'coords'));
    place.append(text);
    if (phone && item.position) place.append(navButton(item));
    info.append(place);

    addPhotos(photos, item);

    if (past && !item.history.length) past.append(el('p', '등록된 이력이 없습니다.'));
    for (const record of past ? item.history : []) {
      const entry = el('div', undefined, 'history');
      const title = el('div');
      title.append(badge(normalizeGrade(record['등급'])),
        el('strong', ` ${record['점검일'] || '날짜 없음'} ${record['점검종류'] || ''}`));
      entry.append(title);
      for (const col of LONG_FIELDS) {
        if (record[col]) entry.append(el('div', `${col}: ${record[col]}`));
      }
      past.append(entry);
    }
    restore();
  }

  function renderForm(panel) {
    const box = el('form', undefined, 'edit');
    const head = el('div', undefined, 'form-head');
    head.append(el('h2', form.row ? '전체 수정' : `${noun()} 추가`));
    box.append(head);
    // 다시 그려도 보던 칸과 높이를 유지한다
    const target = form;
    const formPages = travel() ? TRAVEL_PAGES : FORM_PAGES;
    const { pages, restore } = pager(box, formPages.map(([title]) => title), target);

    formPages.forEach(([, names], index) => {
      const page = pages[index];
      if (!names.length) return;
      const grid = el('div', undefined, 'grid basic');
      for (const name of names) {
        const label = field(name, form.values);
        label.style.gridColumn = `span ${SPANS[name]}`;
        grid.append(label);
        if (name === '주소') {
          const search = button('주소 검색', searchAddress);
          search.className = 'search';
          grid.append(search);
        }
        if (name !== '경도') continue;
        const pick = button(editing ? '위치 지정 끝내기' : '위치 지정', () => {
          if (editing) { stopEditing(); renderDetail(); return; }
          // 위치가 아직 없을 때만 바로 내 위치를 잡는다 (있는 좌표는 덮어쓰지 않는다)
          const known = position(form.values['위도'], form.values['경도'], travel())
            || geoCache.get(cleanAddress(form.values['주소']));
          if (!known && cleanAddress(form.values['주소'])) { searchAddress(true); return; }
          startEditing();
          renderDetail();
          if (!known) placeHere();
        });
        pick.className = 'wide';
        grid.append(pick);
        // 안내는 한 곳에만: 검색 결과 > 지정 중 안내 > 평소 안내
        grid.append(el('div', form.note || (editing ? '지도를 누르거나 파란 핀을 끌어 지정합니다. ◎는 내 위치입니다.'
          : `좌표를 비워 두면 주소로 찾아 지도에 표시합니다.${travel() ? ' 해외는 지도에서 지정하거나 좌표를 적습니다.' : ''}`), 'hint wide'));
      }
      page.append(grid);
    });

    const history = travel() ? null : pages[pages.length - 1];
    // 전차 점검 한 건만 입력한다. 이력이 여러 건이면 가장 최근 것을 보여 주고 나머지는 그대로 둔다.
    // 빈 칸으로 둔 새 이력은 저장하지 않는다
    if (history) {
      if (!form.entries.length) form.entries.push({ record: null, values: {}, changed: false, removed: false });
      history.append(historyFields(form.entries[0]));
    }

    if (form.row) {
      const remove = button(`${noun()} 삭제`, removeFacility);
      remove.className = 'danger';
      head.append(remove);
    }
    const submit = el('button', '저장');
    submit.className = 'primary';
    head.append(button('취소', cancelForm), submit);
    if (form.error) head.append(el('p', form.error, 'error'));
    box.addEventListener('submit', (event) => { event.preventDefault(); submitForm(); });
    panel.append(box);
    restore();
  }

  async function submitForm() {
    // 바꾼 것이 없으면 그대로 닫는다
    if (!form.changed && form.row) { cancelForm(); return; }
    const temporary = isSample;
    const projectId = data.id;
    const result = saveAll(data, form.row, form.values, form.entries);
    if (result.error) {
      // 고쳐야 할 칸을 펼친다
      form.error = result.error;
      form.page = /이력/.test(result.error) ? 2 : 0;
      renderDetail();
      return;
    }
    clearDraft();
    form = null;
    stopEditing();
    // 이름이 바뀌면 사진도 새 이름으로 옮긴다
    if (result.oldName) {
      const from = temporary ? result.oldName : photoKey(projectId, result.oldName);
      const to = temporary ? result.name : photoKey(projectId, result.name);
      try { await Photos.update((key) => key === from, to, temporary); }
      catch (error) { console.error(error); say('사진의 시설물명을 바꾸지 못했습니다.'); }
    }
    refresh(result.row);
  }

  async function removeFacility() {
    const item = selected;
    if (!confirm(`'${item['시설물명']}' ${travel() ? '장소를 사진' : '시설물을 점검 이력·현장사진'}과 함께 삭제할까요? 되돌릴 수 없습니다.`)) return;
    const temporary = isSample;
    const projectId = data.id;
    clearDraft();
    form = null;
    stopEditing();
    const { removedName } = deleteFacility(data, item.row);
    targets.delete(item);
    if (removedName) {
      const key = temporary ? removedName : photoKey(projectId, removedName);
      try { await Photos.update((k) => k === key, null, temporary); }
      catch (error) { console.error(error); say('사진을 지우지 못했습니다.'); }
    }
    refresh(null);
  }

  function renderDetail() {
    const panel = $('detail');
    // 입력 화면을 다시 그려도 보던 위치를 유지한다
    panel.dataset.scroll = panel.querySelector('.edit') ? panel.scrollTop : 0;
    panel.hidden = !selected && !form;
    panel.replaceChildren();
    panel.classList.toggle('editing', !!form);
    panel.classList.toggle('paged', !form && !!selected);
    panel.classList.toggle('placing', !!form && !!editing);
    if (form) {
      renderForm(panel);
    } else if (selected) {
      renderView(panel, selected);
    }
    map.invalidateSize();
  }

  let photoUrls = [];

  async function addPhotos(panel, item) {
    const temporary = isSample;
    const name = item['시설물명'];
    const key = temporary ? name : photoKey(data.id, name);
    const box = el('div', undefined, 'photos');
    const input = el('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.multiple = true;
    input.hidden = true;
    const label = el('label', '사진 추가', 'button');
    label.append(input);
    panel.append(label, box);

    const fill = async () => {
      const photos = await Photos.list(key, temporary);
      photoUrls.forEach(URL.revokeObjectURL);
      photoUrls = [];
      box.replaceChildren();
      if (!photos.length) box.append(el('span', '등록된 사진이 없습니다.'));
      for (const photo of photos) {
        const url = URL.createObjectURL(photo.blob);
        photoUrls.push(url);
        const link = el('a');
        link.href = url;
        const at = photos.indexOf(photo);
        link.addEventListener('click', (event) => { event.preventDefault(); openViewer(photos, at, name); });
        const img = el('img');
        thumbUrl(photo).then((small) => { img.src = small; });
        img.alt = `${name} 현장사진 ${photo.addedAt.slice(0, 10)}`;
        link.append(img);
        const wrap = el('div', undefined, 'photo');
        const del = button('×', () => deletePhoto(photo, temporary).then(fill).then(redrawPhotos));
        del.setAttribute('aria-label', '사진 삭제');
        wrap.append(link, del);
        box.append(wrap);
      }
    };

    input.addEventListener('change', async () => {
      const files = [...input.files];
      input.value = '';
      let failed = 0;
      for (const file of files) {
        try { await Photos.add(key, file, temporary); }
        catch (error) { console.error(error); failed++; }
      }
      await fill();
      redrawPhotos();
      if (failed) say(`사진 ${failed}장을 저장하지 못했습니다.`);
    });

    try { await fill(); }
    catch (error) { console.error(error); box.append(el('span', '사진을 불러오지 못했습니다.')); }
  }

  function redrawPhotos() {
    render(false);
    if (routeOpen && plan) drawRoute(false);
  }

  async function deletePhoto(photo, temporary) {
    if (!confirm('이 사진을 삭제할까요? 되돌릴 수 없습니다.')) return;
    if (temporary) { Photos.removeTemporary(photo.id); return; }
    try {
      // 팀에 올린 사진은 팀에서도 지워야 다시 내려오지 않는다
      if (photo.synced && client) {
        if (!(await client.auth.getSession()).data.session) {
          say('팀에 올린 사진은 로그인한 뒤 삭제할 수 있습니다.');
          return;
        }
        await Sync.removePhoto(client, photo.id);
      }
      await Photos.remove(photo.id);
    } catch (error) {
      console.error(error);
      say('사진을 삭제하지 못했습니다.');
    }
  }

  // 휴대폰 GPS(PC는 브라우저의 위치 추정)
  function myPosition() {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) { reject(new Error('이 기기는 현재 위치를 알려 주지 않습니다.')); return; }
      navigator.geolocation.getCurrentPosition(({ coords }) => {
        const at = position(coords.latitude.toFixed(6), coords.longitude.toFixed(6), travel());
        if (at) resolve({ at, accuracy: Math.round(coords.accuracy) });
        else reject(new Error('국내 범위를 벗어난 위치입니다.'));
      }, (error) => reject(new Error(error.code === 1 ? '위치 사용을 허용해 주세요.'
        : '현재 위치를 찾지 못했습니다. 잠시 뒤 다시 눌러 주세요.')),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 10000 });
    });
  }

  async function placeHere() {
    const target = form;
    const note = (message) => { if (form === target) { form.note = message; renderDetail(); } };
    const before = `${target.values['위도']},${target.values['경도']}`;
    note('현재 위치를 찾는 중입니다…');
    try {
      const { at, accuracy } = await myPosition();
      // 기다리는 동안 지도를 눌러 정했으면 그대로 둔다
      if (form !== target || !editing || before !== `${target.values['위도']},${target.values['경도']}`) return;
      stopEditing();
      startEditing(at);
      renderDetail();
      setPosition({ lat: at[0], lng: at[1] });
      note(`현재 위치를 넣었습니다(오차 약 ${accuracy}m). 지도를 눌러 고칠 수 있습니다.`);
    } catch (error) {
      console.error(error);
      note(error.message);
    }
  }

  // 입력 화면에서 지도로 위치를 고를 때 쓰는 핀
  function startEditing(found) {
    pickingStart = false;
    const now = found || position(form.values['위도'], form.values['경도'], travel())
      || geoCache.get(cleanAddress(form.values['주소']));
    const at = now ? L.latLng(now) : map.getCenter();
    editing = L.marker(at, { draggable: true, zIndexOffset: 1000 })
      .on('dragend', () => setPosition(editing.getLatLng())).addTo(map);
    if (now) map.setView(at, Math.max(map.getZoom(), 16));
    updateHere();
  }

  function stopEditing() {
    if (editing) editing.remove();
    editing = null;
    updateHere();
  }

  function setPosition(latlng) {
    // 지도를 옆으로 한 바퀴 넘겨도 경도는 -180~180으로 넣는다
    const { lat, lng } = L.latLng(latlng).wrap();
    for (const [name, value] of [['위도', lat], ['경도', lng]]) {
      form.values[name] = value.toFixed(6);
      $('detail').querySelector(`[name="${name}"]`).value = form.values[name];
    }
    form.changed = true;
    saveDraft();
  }

  map.on('click', (event) => {
    if (editing) { editing.setLatLng(event.latlng); setPosition(event.latlng); return; }
    if (!pickingStart) return;
    const at = event.latlng.wrap();
    const next = position(at.lat.toFixed(6), at.lng.toFixed(6), travel());
    if (!next) { say('국내 범위를 벗어난 위치는 출발지로 정할 수 없습니다.'); return; }
    start = next;
    startAddress = '';
    pickingStart = false;
    try { localStorage.setItem(START_KEY, JSON.stringify(start)); } catch { /* 이번만 사용 */ }
    dropPlan();
  });

  // 대상·출발지·조건이 바뀌면 이전 추천은 버린다
  let planToken = 0;

  // 짜 둔 동선(직접 바꾼 일차 포함)이 지워지기 전에 묻는다
  const mayDrop = () => (!plan && !(pendingTrip && pendingTrip.plan))
    || confirm('짜 둔 동선이 지워집니다. 직접 바꾼 일차도 함께 지워집니다. 계속할까요?');

  function dropPlan() {
    planToken++;
    pendingTrip = null;
    plan = null;
    activeDay = -1;
    onList = false;
    touched = false;
    renderRoute();
  }

  let roadQueue = Promise.resolve();
  const roadCache = new Map();
  function roadGet(url) {
    if (roadCache.has(url)) return Promise.resolve(roadCache.get(url));
    const result = roadQueue.then(async () => {
      const response = await fetch(url, { signal: AbortSignal.timeout(15000) })
        .catch(() => { throw new Error('길찾기 서버에 연결하지 못했습니다.'); });
      if (!response.ok) throw new Error(`길찾기 서버 ${response.status}`);
      const body = await response.json();
      if (body.code === 'Ok') roadCache.set(url, body);
      return body;
    });
    const pause = () => new Promise((resolve) => setTimeout(resolve, 1100));
    roadQueue = result.then(pause, pause);
    return result;
  }

  const duration = (min) => {
    const total = Math.round(min);
    return total < 60 ? `${total}분` : `${Math.floor(total / 60)}시간 ${total % 60}분`;
  };
  const leg = (km, min) => `${km.toFixed(1)} km${min === undefined ? '' : ', ' + duration(min)}`;

  function pin(label, color) {
    return L.divIcon({ className: '', iconSize: null,
      html: Object.assign(el('div', label, 'pin'), {
        style: `--c:${color};width:32px;height:23px;transform:translate(-50%,-130%)`,
      }) });
  }

  let activeDay = -1; // -1: 모든 일차
  let onList = false; // 휴대폰에서 시설물 목록 카드를 보는 중
  let planContext = null; // 일차를 바꿀 때 다시 계산하는 데 쓰는 조건

  let toastTimer = 0;
  function toast(message) {
    $('toast').textContent = message;
    $('toast').hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { $('toast').hidden = true; }, 2200);
  }

  async function copyAddress(item) {
    if (!item['주소']) { toast('등록된 주소가 없습니다.'); return; }
    try {
      await navigator.clipboard.writeText(item['주소']);
      toast(`주소를 복사했습니다: ${item['주소']}`);
    } catch (error) {
      console.error(error);
      toast('주소를 복사하지 못했습니다.');
    }
  }

  const isAndroid = /Android/i.test(navigator.userAgent);
  const isApple = /iPhone|iPad|iPod/i.test(navigator.userAgent)
    || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

  // 아이폰: 잠시 뒤에도 화면이 그대로면 앱이 없는 것으로 보고 App Store로 간다 (네이버 안내 방식)
  function openStoreIfMissing(store = NAV_APPS.naver.store) {
    const clicked = Date.now();
    const timer = setTimeout(() => {
      // 앱에 다녀온 뒤 늦게 실행되면 이동하지 않는다
      if (!document.hidden && Date.now() - clicked < 2000) {
        location.href = `https://apps.apple.com/app/id${store}`;
      }
    }, 1500);
    const cancel = () => { if (document.hidden) clearTimeout(timer); };
    document.addEventListener('visibilitychange', cancel, { once: true });
    window.addEventListener('pagehide', () => clearTimeout(timer), { once: true });
  }

  const NAV_KEY = 'facility-map-nav';
  let navApp = NAV_APPS[localStorage.getItem(NAV_KEY)] ? localStorage.getItem(NAV_KEY) : 'naver';
  const phone = isAndroid || isApple;

  function navButton(item) {
    const a = el('a', '길찾기', 'go');
    if (!isDomestic(item.position)) {
      a.href = worldLink(item.position, isApple);
      a.target = '_blank';
      a.rel = 'noopener';
      a.setAttribute('aria-label', `${item['시설물명']} ${isApple ? '애플지도' : '구글지도'} 길찾기`);
      a.addEventListener('click', (event) => event.stopPropagation());
      return a;
    }
    a.href = navLink(navApp, { name: item['시설물명'], position: item.position },
      location.origin + location.pathname, isAndroid);
    a.setAttribute('aria-label', `${item['시설물명']} ${NAV_APPS[navApp].label} 길찾기`);
    const { store } = NAV_APPS[navApp];
    a.addEventListener('click', (event) => {
      event.stopPropagation();
      if (isApple) openStoreIfMissing(store);
    });
    return a;
  }

  $('nav-app').addEventListener('click', (event) => {
    const { app } = event.target.dataset;
    if (!app) return;
    navApp = app;
    try { localStorage.setItem(NAV_KEY, app); } catch { /* 이번만 사용 */ }
    const scroll = $('days').scrollLeft;
    renderRoute();
    touched = false;
    $('days').scrollLeft = scroll;
    renderDetail();
  });

  // 휴대폰은 네이버지도 앱 길찾기, PC는 문서화된 길찾기 주소가 없어 장소 보기
  function naverButtons(box, day, points) {
    const link = (text, href, outside) => {
      const a = el('a', text);
      a.href = href;
      if (outside) { a.target = '_blank'; a.rel = 'noopener'; }
      a.addEventListener('click', (event) => event.stopPropagation());
      box.append(a);
      return a;
    };
    const abroad = day.stops.some(({ item }) => !isDomestic(item.position));
    if (!isAndroid && !isApple) {
      if (abroad) {
        const [lat, lng] = day.stops[0].item.position;
        link('구글지도에서 첫 방문지 보기', `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`, true);
        return;
      }
      const first = day.stops[0].item;
      link('네이버지도에서 첫 방문지 보기',
        `https://map.naver.com/p/search/${encodeURIComponent(first['주소'] || first['시설물명'])}`, true);
      return;
    }
    // 첫 지점(출발지·전날 마지막 장소)은 빼고 넘겨 현재 위치에서 길을 찾게 한다
    // 해외는 하루 경로를 한 번에 넘기지 않고 한 곳씩 길을 찾는다
    if (navApp !== 'naver' || abroad) return;
    const routes = naverRoutes(points.slice(1), location.origin + location.pathname);
    routes.forEach((route, i) => {
      // 안드로이드의 intent 주소는 앱이 없으면 스스로 Play 스토어로 간다
      const a = link(routes.length > 1 ? `하루 경로 한번에 ${i + 1}` : '하루 경로 한번에 (네이버지도)',
        isAndroid ? `intent://${route}#Intent;scheme=nmap;action=android.intent.action.VIEW;`
          + 'category=android.intent.category.BROWSABLE;package=com.nhn.android.nmap;end'
          : `nmap://${route}`);
      if (isApple) a.addEventListener('click', () => openStoreIfMissing());
    });
  }

  const dayPoints = (day, d) => {
    const returnHome = $('return-home').checked;
    const points = [{ name: d && !returnHome ? '전날 마지막 장소' : '출발지', position: day.from },
      ...day.stops.map(({ item }) => ({ name: item['시설물명'], position: item.position }))];
    if (returnHome) points.push({ name: '출발지', position: start });
    return points;
  };

  const ROUTE_CREDIT = '경로 OSRM(© OpenStreetMap) '
    + '<a href="https://www.openstreetmap.org/fixthemap" target="_blank" rel="noopener">지도 수정</a>';

  // 지도에는 고른 일차의 동선만 그린다
  function drawRoute(fit) {
    routeLayer.clearLayers();
    map.attributionControl.removeAttribution(ROUTE_CREDIT);
    if (routeOpen && plan && plan.some((day) => day.line)) map.attributionControl.addAttribution(ROUTE_CREDIT);
    // 일정이 나오면 다른 시설물 점은 숨긴다
    if (routeOpen && plan) map.removeLayer(layer); else { layer.addTo(map); updateTags(); }
    if (!routeOpen) return;
    if (start) L.marker(start, { icon: pin('출발', '#111'), interactive: false, zIndexOffset: 600 }).addTo(routeLayer);
    const bounds = start ? [start] : [];
    const shownStops = (plan || []).reduce((sum, day, d) => sum + (activeDay < 0 || d === activeDay
      ? day.stops.length : 0), 0);
    (plan || []).forEach((day, d) => {
      if (activeDay >= 0 && d !== activeDay) return;
      const color = DAY_COLORS[d % DAY_COLORS.length];
      day.stops.forEach(({ item }, i) => {
        const stop = L.marker(item.position, { icon: pin(`${d + 1}-${i + 1}`, color), zIndexOffset: 500 })
          .on('click', () => copyAddress(item)).addTo(routeLayer);
        if (shownStops <= TAG_LIMIT) nameTag(stop, item, { offset: [16, -18] });
        bounds.push(item.position);
      });
      // 도로 경로는 실선, 직선거리는 점선
      const line = day.line || dayPoints(day, d).map((p) => p.position);
      // 위성지도에서도 보이게 어두운 바깥선, 흰 테두리, 색 선을 겹친다
      const stroke = (style) => L.polyline(line, { interactive: false, opacity: 1, ...style }).addTo(routeLayer);
      stroke({ color: '#000', opacity: .35, weight: day.line ? 11 : 8 });
      stroke({ color: '#fff', weight: day.line ? 9 : 6 });
      stroke(day.line ? { color, weight: 5 } : { color, weight: 3, dashArray: '6 6' });
      bounds.push(...line);
    });
    const shown = (plan || []).some((day, d) => (activeDay < 0 || d === activeDay)
      && day.stops.some(({ item }) => item === selected));
    if (plan && selected?.position && !shown) {
      L.marker(selected.position, { icon: pin('선택', '#007aff'), zIndexOffset: 700 }).addTo(routeLayer);
    }
    if (fit && plan && bounds.length) {
      map.invalidateSize();
      map.fitBounds(bounds, { padding: [30, 30], maxZoom: 14 });
    }
  }

  function markDay() {
    [...$('day-tabs').children].forEach((tab, i) => tab.setAttribute('aria-selected',
      onList ? i === 0 : i - 2 === activeDay));
    [...$('days').children].forEach((card, i) => card.classList.toggle('on', i > 1 && i - 2 === activeDay));
  }

  // 카드: 0번은 시설물 목록, 1번은 전체 요약, d + 2번이 d일차
  const cardIndex = () => (onList ? 0 : activeDay < 0 ? 1 : activeDay + 2);

  function scrollToCard(index, behavior) {
    const box = $('days');
    const card = box.children[index];
    if (!card) return;
    touched = false;
    if (window.matchMedia('(max-width: 700px)').matches) {
      box.scrollTo({ left: card.offsetLeft - box.firstChild.offsetLeft, behavior });
    } else card.scrollIntoView({ block: 'nearest' });
  }

  // d: -2 시설물 목록, -1 전체, 0부터 일차
  function showDay(d, scroll) {
    onList = d === -2;
    const day = onList ? -1 : d;
    const changed = day !== activeDay;
    activeDay = day;
    if (scroll) scrollToCard(cardIndex(), 'smooth');
    markDay();
    if (changed) { drawRoute(true); saveTrip(); }
  }

  // 동선을 둔 채로 시설물 정보를 본다
  let cardScroll = 0;
  function peek(item) {
    if (!leaveForm()) return;
    cardScroll = $('days').scrollLeft;
    selected = item;
    render(false);
    renderDetail();
    drawRoute(false);
    if (item.position) map.setView(item.position, Math.max(map.getZoom(), 14));
  }

  function listCard() {
    const box = el('div', undefined, 'day list-card');
    const list = el('ul');
    for (const item of parsed.items) {
      const d = plan.findIndex((day) => day.stops.some((stop) => stop.item === item));
      const info = el('span');
      info.append(el('span', item['시설물명']),
        el('small', d >= 0 ? `${d + 1}일차` : item.position ? '일정에 없음' : '위치 없음'));
      const open = button('', () => peek(item));
      open.append(itemBadge(item), info);
      const li = el('li');
      li.append(open);
      list.append(li);
    }
    box.append(list);
    return box;
  }

  // 전체 요약: 일차마다 방문 순서와 거리를 한눈에 보고, 누르면 그 일차로 간다
  function allCard() {
    const box = el('div', undefined, 'day all-card');
    const sum = (key) => plan.reduce((total, day) => total + day[key], 0);
    const head = el('div', undefined, 'day-head');
    const total = el('div');
    total.append(el('strong', `${sum('totalKm').toFixed(1)} km`),
      el('small', plan.every((day) => day.line) ? `운전 약 ${duration(sum('totalMin'))}` : '직선거리 포함'));
    head.append(el('h4', '전체'), total);
    const list = el('ul');
    plan.forEach((day, d) => {
      const open = button('', () => showDay(d, true));
      open.style.setProperty('--day', DAY_COLORS[d % DAY_COLORS.length]);
      open.append(el('strong', `${d + 1}일차 · ${day.stops.length}곳 · ${day.totalKm.toFixed(1)} km`),
        el('small', day.stops.map(({ item }) => item['시설물명']).join(' → ')));
      const li = el('li');
      li.append(open);
      list.append(li);
    });
    box.append(head, list);
    return box;
  }

  // 한 시설물을 다른 일차로 옮기고 두 일차의 순서와 거리를 다시 계산한다
  async function moveStop(item, fromDay, toDay) {
    const groups = plan.map((day) => day.stops.map((stop) => stop.item));
    groups[fromDay] = groups[fromDay].filter((other) => other !== item);
    groups[toDay] = [...(groups[toDay] || []), item];
    const { from, options, road } = planContext;
    let { cost } = planContext;
    const token = ++planToken;
    for (const select of $('days').querySelectorAll('select')) select.disabled = true;
    say('동선을 다시 계산하는 중입니다…');
    if (road && !cost) {
      try {
        cost = await roadCost([from, ...groups.flat().map((i) => i.position)], roadGet);
        planContext.cost = cost;
      } catch (error) { console.error(error); }
    }
    let next = planDays(from, groups, { ...options, cost });
    let problem = '';
    if (road) {
      try { next = await toRoad(next, from, options.returnHome, roadGet); }
      catch (error) {
        console.error(error);
        problem = error.message;
        next = planDays(from, groups, { ...options, cost });
      }
    }
    if (token !== planToken) return;
    plan = next;
    activeDay = plan.findIndex((day) => day.stops.some((stop) => stop.item === item));
    onList = false;
    render(false);
    renderRoute();
    drawRoute(true);
    toast(`${item['시설물명']} → ${activeDay + 1}일차`);
    if (problem) say(`도로 경로를 받지 못해 직선거리로 계산했습니다. (${problem})`);
  }

  // 옆으로 밀어 넘기면 지도도 그 일차로 바뀐다
  let swipeTimer = 0;
  let touched = false;
  $('days').addEventListener('pointerdown', () => { touched = true; });
  $('days').addEventListener('touchstart', () => { touched = true; }, { passive: true });
  $('days').addEventListener('scroll', () => {
    clearTimeout(swipeTimer);
    swipeTimer = setTimeout(() => {
      const box = $('days');
      if (!touched || box.scrollWidth <= box.clientWidth) return;
      const step = box.children.length > 1 ? box.children[1].offsetLeft - box.children[0].offsetLeft : 1;
      const card = Math.max(0, Math.min(box.children.length - 1, Math.round(box.scrollLeft / step)));
      showDay(card > 1 ? card - 2 : card ? -1 : -2, false);
    }, 120);
  });

  function renderRoute() {
    $('route').hidden = !routeOpen;
    $('days').replaceChildren();
    $('day-tabs').replaceChildren();
    $('save-plan').disabled = !plan;
    $('replan').hidden = !plan;
    $('day-tabs').hidden = !plan;
    // 네이버·티맵 선택은 국내 방문지가 있을 때만 보인다
    $('nav-app').hidden = !plan || !phone
      || !plan.some((day) => day.stops.some(({ item }) => isDomestic(item.position)));
    for (const b of $('nav-app').querySelectorAll('button')) b.setAttribute('aria-checked', b.dataset.app === navApp);
    $('route').classList.toggle('results', !!plan);
    updateHere();
    saveTrip();
    $('pick-start').textContent = pickingStart ? '지정 끝내기' : '위치 지정';
    if (!routeOpen) { drawRoute(false); map.invalidateSize(); return; }

    $('make-plan').textContent = targets.size ? `${targets.size}곳 방문 순서 추천` : '목록에서 방문할 곳을 체크하세요';
    $('start-text').textContent = pickingStart ? '지도를 눌러 출발지를 정하세요.'
      : startAddress ? `${startAddress} (이번에만 사용)`
      : start ? start.map((n) => n.toFixed(5)).join(', ') : '아직 정하지 않았습니다.';
    if (plan && activeDay >= plan.length) activeDay = -1;

    if (plan) {
      for (const [name, d] of [['목록', -2], ['전체', -1], ...plan.map((_, i) => [`${i + 1}일차`, i])]) {
        const tab = button(name, () => showDay(d, true));
        tab.setAttribute('role', 'tab');
        if (d === -2) tab.className = 'list-tab';
        $('day-tabs').append(tab);
      }
      $('days').append(listCard(), allCard());
    }

    (plan || []).forEach((day, d) => {
      const color = DAY_COLORS[d % DAY_COLORS.length];
      const box = el('div', undefined, 'day');
      box.style.setProperty('--day', color);
      box.addEventListener('click', () => showDay(d, false));
      const head = el('div', undefined, 'day-head');
      const total = el('div');
      total.append(el('strong', `${day.totalKm.toFixed(1)} km`),
        el('small', day.line ? `운전 약 ${duration(day.totalMin)}` : '직선거리'));
      head.append(el('h4', `${d + 1}일차`), total);
      const stops = el('ol');
      const row = (badge, name, km, min, item) => {
        const li = el('li');
        const info = el(item ? 'button' : 'div', undefined, 'stop');
        info.append(el('span', name), el('small', leg(km, min)));
        if (item) {
          info.type = 'button';
          info.title = '눌러서 주소 복사';
          if (item['주소']) info.append(el('small', `${item['주소']} · 복사`, 'address'));
          info.addEventListener('click', () => copyAddress(item));
        }
        li.append(el('b', badge), info);
        if (item) {
          const move = el('select', undefined, 'move-day');
          move.setAttribute('aria-label', `${name} 방문 일차`);
          plan.forEach((_, i) => move.append(new Option(`${i + 1}일차`, i)));
          move.append(new Option('새 일차', plan.length));
          move.value = d;
          move.addEventListener('click', (event) => event.stopPropagation());
          move.addEventListener('change', () => moveStop(item, d, Number(move.value)));
          const side = el('div', undefined, 'side');
          side.append(move);
          if (phone) side.append(navButton(item));
          li.append(side);
        }
        stops.append(li);
      };
      day.stops.forEach(({ item, km, min }, i) => row(String(i + 1), item['시설물명'], km, min, item));
      if (day.backKm) row('↩', '출발지 복귀', day.backKm, day.backMin);
      box.append(head, stops);
      naverButtons(box, day, dayPoints(day, d));
      $('days').append(box);
    });
    markDay();
    drawRoute(false);
    map.invalidateSize();
    if (plan) scrollToCard(cardIndex(), 'auto');
  }

  $('replan').addEventListener('click', () => { if (mayDrop()) dropPlan(); });

  $('route-toggle').addEventListener('click', () => {
    if (!leaveForm()) return;
    stopEditing();
    setSearch(false);
    routeOpen = !routeOpen;
    pickingStart = false;
    if (routeOpen) selected = null;
    render(false);
    renderDetail();
    renderRoute();
  });
  // 현재 위치를 출발지로. 기다리는 동안 지도를 눌렀거나 지정을 끝냈으면 버린다
  async function startHere() {
    say('현재 위치를 찾는 중입니다…');
    try {
      const { at, accuracy } = await myPosition();
      if (!pickingStart) return;
      start = at;
      startAddress = '';
      try { localStorage.setItem(START_KEY, JSON.stringify(start)); } catch { /* 이번만 사용 */ }
      dropPlan();
      map.setView(at, 16);
      say(`내 위치를 출발지로 정했습니다(오차 약 ${accuracy}m). 지도를 눌러 고칠 수 있습니다.`);
    } catch (error) {
      console.error(error);
      say(`${error.message} 지도를 눌러 지정해 주세요.`);
    }
  }

  $('pick-start').addEventListener('click', () => {
    pickingStart = !pickingStart;
    renderRoute();
    if (pickingStart && !start) startHere();
  });
  $('start-search').addEventListener('submit', async (event) => {
    event.preventDefault();
    const address = cleanAddress($('start-address').value);
    if (!address) { say('출발지 주소를 입력해 주세요.'); return; }
    say('주소를 찾는 중…');
    try {
      const found = geoCache.get(address) || await geocode(address);
      if (!found) { say('주소를 찾지 못했습니다. 도로명이나 지번까지 입력해 주세요.'); return; }
      geoCache.set(address, found);
      start = found;
      startAddress = address;
      pickingStart = false;
      $('start-address').value = '';
      $('start-address').blur();
      dropPlan();
      map.setView(found, 14);
      say(`출발지를 정했습니다: ${address}`);
    } catch (error) {
      console.error(error);
      say(`주소 검색 실패: ${error.message}`);
    }
  });
  $('per-day').addEventListener('input', dropPlan);
  // 0이나 빈 칸, 20보다 큰 수는 입력을 마치면 바로잡아 보여 준다
  $('per-day').addEventListener('change', () => {
    const typed = Number($('per-day').value);
    const fixed = Math.min(20, Math.max(1, Math.floor(typed) || 1));
    if ($('per-day').value === String(fixed)) return;
    $('per-day').value = fixed;
    toast(`하루 방문 수는 1~20곳입니다. ${fixed}곳으로 바꿨습니다.`);
  });
  $('return-home').addEventListener('change', dropPlan);
  $('make-plan').addEventListener('click', async () => {
    if (!targets.size) { say('방문할 곳을 먼저 체크해 주세요.'); return; }
    if (!start) { say('출발지를 먼저 지정해 주세요.'); return; }
    const chosen = [...targets];
    const from = start;
    const options = { perDay: Number($('per-day').value), returnHome: $('return-home').checked };
    dropPlan();
    const token = planToken;
    let next = null;
    let problem = '';
    $('make-plan').disabled = true;
    say('도로 경로를 계산하는 중입니다…');
    try {
      if (chosen.length > ROAD_LIMIT) throw new Error(`도로 경로는 ${ROAD_LIMIT}곳까지 계산합니다.`);
      const cost = await roadCost([from, ...chosen.map((i) => i.position)], roadGet);
      next = await toRoad(planRoute(from, chosen, { ...options, cost }), from, options.returnHome, roadGet);
      planContext = { from, options, cost, road: true };
    } catch (error) {
      console.error(error);
      problem = error.message;
      next = planRoute(from, chosen, options);
      planContext = { from, options, cost: undefined, road: false };
    } finally {
      $('make-plan').disabled = false;
    }
    // 계산하는 동안 대상이나 조건이 바뀌었으면 버린다
    if (token !== planToken) return;
    plan = next;
    render(false);
    renderRoute();
    $('route').scrollTop = 0;
    if (problem) say(`도로 경로를 받지 못해 직선거리로 계산했습니다. (${problem})`);
    drawRoute(true);
  });
  $('save-plan').addEventListener('click', () => {
    const rows = plan.flatMap((day, d) => day.stops.map(({ item, km, min }, i) => ({
      '일자': `${d + 1}일차`, '순서': i + 1, '시설물명': item['시설물명'], '종류': item['종류'],
      '주소': item['주소'], '위도': item.byAddress ? '' : item.position[0], '경도': item.byAddress ? '' : item.position[1],
      '등급': item['등급'], [day.line ? '이전 지점에서 도로거리(km)' : '이전 지점에서 직선거리(km)']:
        Number(km.toFixed(1)), '운전시간(분)': min === undefined ? '' : Math.round(min),
    })));
    const book = XLSX.utils.book_new();
    const sheet = XLSX.utils.json_to_sheet(travel()
      ? rows.map(({ '등급': unused, ...row }) => {
        const { '일자': day, '순서': at, ...rest } = row;
        return { '일자': day, '순서': at, ...travelSheetRow(rest) };
      }) : rows);
    sheet['!cols'] = [8, 6, 20, 10, 26, 11, 11, 6, 26, 14].map((wch) => ({ wch }));
    const title = travel() ? '여행일정' : '조사일정';
    XLSX.utils.book_append_sheet(book, sheet, title);
    XLSX.writeFile(book, `${title}.xlsx`);
  });

  function buildBook(rows, history, isTravel) {
    const book = XLSX.utils.book_new();
    const add = (name, list, columns) => {
      const headers = [...new Set([...columns, ...list.flatMap(Object.keys)])];
      // 좌표는 숫자 셀로 내보낸다
      const values = list.map((row) => {
        const copy = { ...row };
        for (const c of ['위도', '경도']) {
          if (copy[c] && Number.isFinite(Number(copy[c]))) copy[c] = Number(copy[c]);
        }
        return copy;
      });
      const sheet = XLSX.utils.json_to_sheet(values, { header: headers });
      sheet['!cols'] = headers.map((c) => ({ wch: ['장소명', '주소', '주요손상', '비고', '메모', '한줄평'].includes(c) ? 26 : 13 }));
      XLSX.utils.book_append_sheet(book, sheet, name);
    };
    if (isTravel) add('장소', rows.map(travelSheetRow), ['장소명', ...TRAVEL_COLUMNS.slice(1)]);
    else {
      add('시설물', rows, COLUMNS);
      add(HISTORY_SHEET, history, HISTORY_COLUMNS);
    }
    return book;
  }

  // asTravel: 지금 여행 프로젝트인지 (이름 열이 '장소명'이 아니어도 장소로 읽는다)
  function readBook(name, buffer, asTravel) {
    if (/\.json$/i.test(name)) {
      const desk = deskBookFromJson(JSON.parse(new TextDecoder('utf-8').decode(buffer).replace(/^\uFEFF/, '')));
      return desk ? { ...fromDesk(desk), dirty: true } : { rows: [], history: [] };
    }
    // CSV는 UTF-8로 읽어야 한글이 깨지지 않는다
    const book = /\.csv$/i.test(name)
      ? XLSX.read(new TextDecoder('utf-8').decode(buffer), { type: 'string', raw: true })
      : XLSX.read(buffer, { cellDates: true });
    // 화면 표시 형식이 아니라 셀의 실제 값을 읽는다 (좌표 소수점이 잘리지 않게)
    const read = (sheet) => (sheet
      ? cleanRows(XLSX.utils.sheet_to_json(book.Sheets[sheet], { defval: '', raw: true }))
      : []);
    const desk = fromDesk(Object.fromEntries(book.SheetNames.map((s) => [s, read(s)])));
    if (desk) return { ...desk, dirty: true };
    const facilityBook = book.SheetNames.some((s) => s === '시설물' || s === HISTORY_SHEET);
    const places = fromTravel(read(book.SheetNames[0]), asTravel && !facilityBook);
    if (places) return { rows: places, history: [], dirty: true, kind: 'travel' };
    return {
      rows: read(book.SheetNames.find((s) => s !== HISTORY_SHEET)),
      history: read(book.SheetNames.find((s) => s === HISTORY_SHEET)),
      dirty: false,
    };
  }

  const unsaved = (project) => (project.dirty ? '\n엑셀로 내보내지 않은 수정이 사라집니다.' : '');

  $('file').addEventListener('change', async (event) => {
    const chosen = [...event.target.files];
    event.target.value = '';
    if (!chosen.length || !leaveForm()) return;
    // 가상 자료 화면에서 올리면 실제 프로젝트가 모르는 사이에 바뀌므로 먼저 알린다
    if (isSample) {
      if (!confirm(`가상 자료를 닫고 '${current().name}' 프로젝트에 올릴까요?`)) return;
      openProject(store.currentId);
    }
    try {
      const next = { rows: [], history: [], dirty: false };
      const unread = [];
      const asTravel = current().kind === 'travel';
      const kinds = new Set();
      for (const file of chosen) {
        const part = readBook(file.name, await file.arrayBuffer(), asTravel);
        if (!parseRows(part.rows).items.length) { unread.push(file.name); continue; }
        kinds.add(part.kind || '');
        next.rows.push(...part.rows);
        next.history.push(...part.history);
        next.dirty = next.dirty || part.dirty;
      }
      if (unread.length) {
        alert(`시설물을 읽지 못한 파일 ${unread.length}개\n${unread.join('\n')}`);
      }
      if (!next.rows.length) {
        say('읽을 자료가 없습니다. 첫 번째 시트에 "시설물명"(여행은 "장소명") 열이 있거나 데스크 자료수집 자료여야 합니다.');
        return;
      }
      if (kinds.size > 1) { say('여행 장소 파일과 시설물 파일은 따로 올려 주세요.'); return; }
      next.kind = [...kinds][0] || undefined;
      const project = current();
      const isTravel = next.kind === 'travel';
      next.edits = {};
      if (project.rows.length) {
        if (isTravel !== (project.kind === 'travel')) {
          alert(`${isTravel ? '여행 장소' : '시설물'} 파일은 '${project.name}' 프로젝트에 올릴 수 없습니다.\n`
            + `[프로젝트] → [새 프로젝트]에서 ${isTravel ? '여행' : '시설물 조사'} 프로젝트를 만들어 올려 주세요.`);
          return;
        }
        // 여행 장소는 조사하는 대로 더해 넣는다. 시설물은 더할지, 목록을 파일로 바꿀지 고른다
        let partial = isTravel;
        if (isTravel) {
          const preview = mergeImport(project, next, { partial });
          if (!confirm(`'${project.name}'에 새 장소 ${preview.added}곳을 더하고, `
            + `같은 이름 ${preview.updated}곳은 파일 내용으로 고칠까요?`)) return;
        } else {
          const choice = await askImport(project, next.rows);
          if (!choice) return;
          partial = choice === 'add';
        }
        let merged = mergeImport(project, next, { partial });
        // 취소(Esc)가 안전한 쪽이 되게 묻는다
        if (merged.conflicts && !confirm(`앱에서 고치거나 더한 ${merged.conflicts}곳이 파일과 다릅니다. 파일 내용으로 덮어쓸까요?\n\n`
          + `확인: 파일 내용으로 덮어씁니다\n취소: 앱에서 고친 값을 남깁니다`)) {
          merged = mergeImport(project, next, { partial, keep: true });
          next.dirty = true;
        }
        Object.assign(next, { rows: merged.rows, history: merged.history, edits: merged.edits,
          dirty: next.dirty || isTravel || (partial && project.dirty) });
      }
      Object.assign(project, next);
      show(project, false);
      save();
    } catch (error) {
      console.error(error);
      say('파일을 읽지 못했습니다.');
    }
  });

  // 시설물 파일을 다시 올릴 때: 'add'(파일에 없는 곳도 남김), 'replace'(목록을 파일로), ''(취소)
  function askImport(project, rows) {
    const dialog = $('import-dialog');
    const names = (list) => new Set(list.map((r) => String(r['시설물명'] || '').trim()).filter(Boolean));
    const now = names(project.rows);
    const file = names(rows);
    const same = [...file].filter((name) => now.has(name)).length;
    const gone = now.size - same;
    $('import-info').textContent = `'${project.name}' ${now.size}곳 · 파일 ${file.size}곳\n`
      + `새 시설물 ${file.size - same}곳, 같은 이름 ${same}곳`;
    $('import-warning').textContent = `추가·고치기: 지금 목록을 두고 파일 내용을 더합니다.\n`
      + `목록 바꾸기: 파일에 없는 ${gone}곳이 목록에서 지워집니다.${unsaved(project)}`;
    dialog.returnValue = '';
    dialog.showModal();
    return new Promise((resolve) => dialog.addEventListener('close', () => {
      resolve(['add', 'replace'].includes(dialog.returnValue) ? dialog.returnValue : '');
    }, { once: true }));
  }

  // ---- 프로젝트 ----
  function askName(title, value, pickKind = false) {
    const dialog = $('name-dialog');
    $('name-kind-row').hidden = !pickKind;
    $('name-kind').value = '';
    $('name-title').textContent = title;
    $('name-input').value = value;
    $('name-error').hidden = true;
    dialog.dataset.old = value;
    dialog.returnValue = '';
    dialog.showModal();
    return new Promise((resolve) => dialog.addEventListener('close', () => {
      const name = $('name-input').value.trim();
      resolve(dialog.returnValue === 'ok' ? name : '');
    }, { once: true }));
  }

  // 이름이 비었거나 겹치면 창을 닫지 않고 알려 준다 (적은 내용이 남는다)
  $('name-dialog').querySelector('form').addEventListener('submit', (event) => {
    if (!event.submitter || event.submitter.value !== 'ok') return;
    const name = $('name-input').value.trim();
    const error = !name ? '이름을 입력해 주세요.'
      : name !== $('name-dialog').dataset.old && store.projects.some((p) => p.name === name)
        ? '같은 이름의 프로젝트가 있습니다.' : '';
    if (!error) return;
    event.preventDefault();
    $('name-error').textContent = error;
    $('name-error').hidden = false;
    $('name-input').focus();
  });
  $('name-input').addEventListener('input', () => { $('name-error').hidden = true; });

  function openProject(id) {
    store.currentId = id;
    show(current(), false);
    save();
  }

  $('project').addEventListener('change', (event) => {
    const id = event.target.value;
    if (!leaveForm()) { fillProjects(); return; }
    if (id !== 'sample') openProject(id);
  });
  $('project-new').addEventListener('click', async () => {
    if (!leaveForm()) return;
    const name = await askName('새 프로젝트 이름', '', true);
    if (!name) return;
    const project = newProject(name, crypto.randomUUID());
    if ($('name-kind').value) project.kind = $('name-kind').value;
    store.projects.push(project);
    openProject(project.id);
  });
  $('project-rename').addEventListener('click', async () => {
    const project = current();
    const name = await askName('프로젝트 이름 변경', project.name);
    if (!name) return;
    project.name = name;
    save();
    fillProjects();
  });
  $('project-delete').addEventListener('click', async () => {
    const project = current();
    if (!confirm(`'${project.name}' 프로젝트를 ${project.kind === 'travel' ? '장소' : '시설물'} ${project.rows.length}곳과 기록·사진까지 함께 삭제할까요? 되돌릴 수 없습니다.${unsaved(project)}`)) return;
    form = null;
    store.projects.splice(store.projects.indexOf(project), 1);
    openProject(store.projects[0].id);
    try { await Photos.update((key) => inProject(key, project.id), null, false); }
    catch (error) { console.error(error); say('사진을 지우지 못했습니다.'); }
  });

  $('add-facility').addEventListener('click', () => {
    setSearch(false);
    routeOpen = false;
    pickingStart = false;
    renderRoute();
    render(false);
    selected = null;
    openForm(null);
  });


  // 가상 자료는 저장하지 않아 실제 프로젝트에 영향이 없다
  const sampleData = () => ({
    id: 'sample', name: '가상', rows: cleanRows(SAMPLE_ROWS), history: cleanRows(SAMPLE_HISTORY), dirty: false,
  });
  $('sample').addEventListener('click', () => { if (leaveForm()) show(sampleData(), true); });

  // 여행 양식: 자료를 모아 이 칸에 맞춰 적으면 그대로 올릴 수 있다
  function travelTemplate() {
    const book = buildBook([
      { '시설물명': '예시) 성산일출봉', '종류': '관광지', '주소': '제주특별자치도 서귀포시 성산읍 일출로 284-12',
        '메모': '아침 일찍 가기', '영업시간': '07:00~20:00', '예상비용': '5,000원' },
      { '시설물명': '예시) 동문시장', '종류': '맛집', '주소': '제주특별자치도 제주시 관덕로14길 20' },
    ], [], true);
    const guide = XLSX.utils.aoa_to_sheet([['열 이름', '적는 법'], ['장소명', '반드시 적습니다. 같은 이름은 새 내용으로 고칩니다'],
      ['종류', Object.keys(TYPE_COLORS).join(', ')], ['주소', '도로명이나 지번 주소 (가게 이름만으로는 위치를 못 찾습니다)'],
      ['위도 · 경도', '알면 적고, 모르면 둘 다 비웁니다. 해외는 주소로 못 찾으므로 꼭 적습니다'], ['방문일', '2026-05-12'], ['별점', '1~5'],
      ['예시 행', "'예시)'로 시작하는 행은 올릴 때 넣지 않습니다"]]);
    guide['!cols'] = [{ wch: 14 }, { wch: 60 }];
    XLSX.utils.book_append_sheet(book, guide, '작성안내');
    XLSX.writeFile(book, '여행장소_양식.xlsx');
  }

  $('template').addEventListener('click', () => {
    if (travel()) { travelTemplate(); return; }
    const sample = sampleData();
    XLSX.writeFile(buildBook(sample.rows, sample.history), '시설물목록_양식.xlsx');
  });

  $('export').addEventListener('click', () => {
    if (!data.rows.length) { say('내보낼 자료가 없습니다.'); return; }
    const filename = `${data.name.replace(/[\\/:*?"<>|]/g, '_')}_${noun()}목록.xlsx`;
    XLSX.writeFile(buildBook(data.rows, data.history, travel()), filename);
    data.dirty = false;
    save();
    render(false);
  });

  // ---- 백업·복원 ----
  const toDataUrl = (blob) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

  // 사진이 많아도 읽을 수 있게 한 줄씩 읽는다
  async function* readLines(file) {
    const reader = file.stream().pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      for (let at = buffer.indexOf('\n'); at >= 0; at = buffer.indexOf('\n')) {
        yield buffer.slice(0, at);
        buffer = buffer.slice(at + 1);
      }
    }
    if (buffer) yield buffer;
  }

  // 첫 줄은 프로젝트, 그다음은 사진 한 장씩
  async function backupParts(projects, photos, currentId, startAt, shared) {
    const header = backupHeader({ currentId, projects }, startAt, photos.length, new Date().toISOString());
    const parts = [JSON.stringify(shared ? { ...header, shared: true } : header) + '\n'];
    for (const { blob, ...photo } of photos) {
      parts.push(new Blob([JSON.stringify({ ...photo, data: await toDataUrl(blob) }) + '\n']));
    }
    return parts;
  }

  const today = () => {
    const now = new Date();
    return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
  };

  function download(file, name) {
    const link = el('a');
    link.href = URL.createObjectURL(file);
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  }

  $('backup').addEventListener('click', async () => {
    if (!leaveForm()) return;
    say('백업 파일을 만드는 중입니다…');
    try {
      const photos = await Photos.all();
      const parts = await backupParts(store.projects, photos, store.currentId, startAddress ? null : start);
      download(new Blob(parts, { type: 'application/octet-stream' }), `시설물지도_백업_${today()}.fmbak`);
      localStorage.setItem(BACKUP_KEY, new Date().toISOString());
      updateBackupState();
      say(`백업 파일을 저장했습니다: 프로젝트 ${store.projects.length}개, 사진 ${photos.length}장 (다운로드 폴더)`);
    } catch (error) {
      console.error(error);
      say(`백업하지 못했습니다. (${error.message})`);
    }
  });

  // ---- 프로젝트 하나를 다른 폰으로 ----
  let shareFile = null;
  $('project-share').addEventListener('click', async () => {
    if (!leaveForm()) return;
    if (isSample) { say('가상 자료는 보낼 수 없습니다. 프로젝트를 선택해 주세요.'); return; }
    let project = current();
    if (!project.rows.length) { say('보낼 시설물이 없습니다.'); return; }
    say('보낼 파일을 만드는 중입니다…');
    try {
      let photos = (await Photos.all()).filter((p) => inProject(p.facility, project.id));
      if (project.id === 'default') {
        if (!project.shareId) { project.shareId = crypto.randomUUID(); save(); }
        ({ project, photos } = moveProject(project, photos, project.shareId));
      }
      const parts = await backupParts([project], photos, project.id, null, true);
      // 안드로이드 공유창은 정해진 파일 종류만 받으므로 글 파일(.txt)로 만든다
      const safe = project.name.replace(/[\\/:*?"<>|]/g, '_');
      shareFile = new File(parts, `시설물지도_${safe}_${today()}.txt`, { type: 'text/plain' });
      $('share-info').textContent = `'${project.name}' 시설물 ${project.rows.length}곳, 사진 ${photos.length}장 `
        + `(${(shareFile.size / 1048576).toFixed(1)}MB)`;
      $('share-send').hidden = !(navigator.canShare && navigator.canShare({ files: [shareFile] }));
      $('share-box').showModal();
      say('');
    } catch (error) {
      console.error(error);
      say(`보낼 파일을 만들지 못했습니다. (${error.message})`);
    }
  });
  // 공유창은 누른 직후에만 열리므로 파일을 만든 뒤 따로 누르게 한다
  $('share-send').addEventListener('click', async () => {
    try {
      await navigator.share({ files: [shareFile] });
      $('share-box').close();
    } catch (error) {
      if (error.name !== 'AbortError') $('share-info').textContent = '보내지 못했습니다. 파일로 저장해 보내 주세요.';
    }
  });
  $('share-save').addEventListener('click', () => {
    download(shareFile, shareFile.name);
    $('share-box').close();
    say(`파일을 저장했습니다: ${shareFile.name} (다운로드 폴더)`);
  });
  $('share-close').addEventListener('click', () => $('share-box').close());

  async function readBackup(file) {
    let header = null;
    const photos = [];
    for await (const line of readLines(file)) {
      if (!header) { header = readBackupHeader(line); continue; }
      const { data: url, ...photo } = JSON.parse(line);
      if (!String(url).startsWith('data:image/jpeg;base64,') || typeof photo.id !== 'string'
        || !header.projects.some((p) => inProject(String(photo.facility), p.id))) {
        throw new Error('백업 파일의 사진 정보가 올바르지 않습니다.');
      }
      photos.push({ ...photo, blob: await (await fetch(url)).blob() });
    }
    if (!header || photos.length !== header.photoCount) throw new Error('백업 파일이 중간에 잘렸습니다.');
    return { header, photos };
  }

  $('restore').addEventListener('change', async (event) => {
    const [file] = event.target.files;
    event.target.value = '';
    if (!file || !leaveForm()) return;
    say('백업 파일을 읽는 중입니다…');
    try {
      let { header, photos } = await readBackup(file);
      const home = store.projects.find((p) => p.id === 'default' && p.shareId);
      const back = home && header.projects.find((p) => p.id === home.shareId);
      if (back) {
        const moved = moveProject(back, photos.filter((p) => inProject(p.facility, back.id)), 'default');
        photos = [...photos.filter((p) => !inProject(p.facility, back.id)), ...moved.photos];
        header = { ...header, currentId: header.currentId === back.id ? 'default' : header.currentId,
          projects: header.projects.map((p) => (p === back ? { ...moved.project, shareId: home.shareId } : p)) };
      }
      const existing = await Photos.all();
      const ids = header.projects.map((p) => p.id);
      const replaced = store.projects.filter((p) => ids.includes(p.id)
        && (p.rows.length || p.history.length || existing.some((x) => inProject(x.facility, p.id))));
      const warning = replaced.length
        ? `\n\n지금 있는 다음 프로젝트는 파일 내용으로 바뀝니다. 되돌릴 수 없습니다.\n`
          + replaced.map((p) => `· ${p.name} (시설물 ${p.rows.length}곳)`).join('\n')
        : '';
      if (!confirm(`${new Date(header.savedAt).toLocaleString('ko-KR')}에 ${header.shared ? '보낸 프로젝트' : '저장한 백업'}입니다.\n`
        + `프로젝트 ${header.projects.length}개, 사진 ${photos.length}장을 불러올까요?${warning}`)) {
        say('불러오기를 취소했습니다.');
        return;
      }
      const next = { currentId: ids.includes(header.currentId) ? header.currentId : ids[0],
        projects: mergeBackup(store.projects, header.projects, header.shared ? ' (받음)' : undefined) };
      localStorage.setItem(STORE_KEY, JSON.stringify(next));
      Object.assign(store, next);
      if (Array.isArray(header.start) && position(...header.start, true)) {
        start = position(...header.start, true);
        startAddress = '';
        localStorage.setItem(START_KEY, JSON.stringify(start));
      }
      // 새 사진을 모두 넣은 뒤에 예전 사진을 지운다
      for (const photo of photos) await Photos.put(photo);
      const kept = new Set(photos.map((p) => p.id));
      for (const photo of existing) {
        if (!kept.has(photo.id) && ids.some((id) => inProject(photo.facility, id))) {
          await Photos.remove(photo.id);
        }
      }
      openProject(store.currentId);
      say(`${header.shared ? '받은 프로젝트를 열었습니다' : '백업을 불러왔습니다'}: 프로젝트 ${header.projects.length}개, 사진 ${photos.length}장`);
    } catch (error) {
      console.error(error);
      say(error instanceof SyntaxError ? '불러오지 못했습니다. 백업 파일이 손상되었거나 중간에 잘렸습니다.'
        : `불러오지 못했습니다. (${error.message})`);
    }
  });

  $('clear').addEventListener('click', async () => {
    if (isSample) { openProject(store.currentId); return; }
    const project = current();
    if (!confirm(`'${project.name}' 프로젝트의 시설물·이력·현장사진을 모두 지울까요? 되돌릴 수 없습니다.${unsaved(project)}`)) return;
    Object.assign(project, { rows: [], history: [], edits: {}, dirty: false });
    show(project, false);
    save();
    try { await Photos.update((key) => inProject(key, project.id), null, false); }
    catch (error) { console.error(error); say('사진을 지우지 못했습니다.'); }
  });

  // ---- 웹앱 전용: 위성지도 키, 휴대폰 설치 ----
  // 저장한 키로 위성 조각 하나를 받아 보고, 실패하면 브이월드가 알려 주는 이유를 보여 준다
  async function checkWebKey() {
    const key = webKey();
    say('위성지도 연결을 확인하는 중입니다…');
    const loaded = await new Promise((resolve) => {
      const image = new Image();
      image.onload = () => resolve(true);
      image.onerror = () => resolve(false);
      image.src = `https://api.vworld.kr/req/wmts/1.0.0/${encodeURIComponent(key)}/Satellite/7/49/109.jpeg`;
    });
    if (loaded) {
      map.removeLayer(streetMap);
      bases['위성지도'].addTo(map);
      localStorage.setItem(BASE_KEY, '위성지도');
      say('위성지도에 연결했습니다.');
      alert('위성지도에 연결했습니다.');
      return;
    }
    let reason = '인증키는 확인됐지만 위성 영상을 받지 못했습니다. 잠시 뒤 다시 저장해 보세요.';
    try { await geocode('서울특별시 중구 세종대로 110'); }
    catch (error) { reason = error.message; }
    say(`위성지도 연결 실패: ${reason}`);
    alert(`위성지도 연결 실패\n\n${reason}\n\n저장된 인증키 길이: ${key.length}자`);
  }

  // 게시할 때 index.html에 적은 버전과 서버의 최신 버전이 다르면 업데이트 버튼을 보여 준다
  function watchUpdate() {
    const mine = document.querySelector('meta[name="app-version"]')?.content;
    if (!mine) return;
    $('version').textContent = `버전 ${mine}`;
    $('version').hidden = false;
    const check = async () => {
      try {
        const response = await fetch('version.json', { cache: 'no-store' });
        if (!response.ok) return;
        const latest = (await response.json()).version;
        $('update').hidden = !latest || latest === mine;
      } catch { /* 인터넷이 끊기면 다음에 확인 */ }
    };
    $('update').addEventListener('click', async () => {
      if (!leaveForm()) return;
      try {
        // 저장해 둔 화면을 새로 받은 뒤 다시 연다. 시설물 자료는 그대로 남는다
        for (const url of ['./', 'index.html']) {
          const response = await fetch(url, { cache: 'reload' });
          if (!response.ok) throw new Error(`${url} ${response.status}`);
        }
        sessionStorage.setItem('facility-map-updated', '1');
        location.reload();
      } catch (error) {
        console.error(error);
        say('업데이트하지 못했습니다. 인터넷 연결을 확인해 주세요.');
      }
    });
    if (sessionStorage.getItem('facility-map-updated')) {
      sessionStorage.removeItem('facility-map-updated');
      toast(`업데이트했습니다. 버전 ${mine}`);
    }
    check();
    document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
    setInterval(check, 10 * 60 * 1000);
  }

  if (isWeb) {
    $('map-key-open').hidden = false;
    $('map-key-open').addEventListener('click', () => {
      $('map-key').value = '';
      $('map-key').placeholder = webKey() ? '저장됨 (바꿀 때만 입력)' : '';
      $('map-key-dialog').returnValue = '';
      $('map-key-dialog').showModal();
    });
    $('map-key-dialog').addEventListener('close', () => {
      const action = $('map-key-dialog').returnValue;
      // 복사해 붙일 때 섞이는 공백을 지운다
      const value = $('map-key').value.replace(/\s/g, '');
      if (action === 'remove') localStorage.removeItem(KEY_KEY);
      else if (action === 'ok' && (value || webKey())) {
        if (value) localStorage.setItem(KEY_KEY, value);
      } else return;
      bases['위성지도'].eachLayer((layer) => layer.redraw());
      geoError = '';
      render(false);
      if (action === 'ok') checkWebKey();
    });
    for (const [rel, href] of [['manifest', 'manifest.webmanifest'], ['apple-touch-icon', 'icon-192.png']]) {
      const link = el('link');
      link.rel = rel;
      link.href = href;
      document.head.append(link);
    }
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(console.error);
    watchUpdate();
  }

  // 상단 묶음 메뉴: 하나만 열고, 고르거나 바깥을 누르거나 Esc면 닫는다
  const menus = [...document.querySelectorAll('header .menu')];
  const closeMenus = (except) => menus.forEach((m) => { if (m !== except) m.open = false; });
  document.addEventListener('click', (event) => {
    const menu = event.target.closest('.menu');
    closeMenus(menu);
    // 파일 선택 창이 먼저 열리도록 잠시 뒤에 닫는다
    if (menu && event.target.closest('.items')) setTimeout(() => closeMenus(), 0);
  });
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape') closeMenus(); });
  // ---- 팀 공유 ----
  const config = window.TEAM_CONFIG || {};
  const client = config.url && config.key && window.supabase
    ? window.supabase.createClient(config.url, config.key) : null;
  const teamSay = (message) => { $('team-status').textContent = message; };

  async function refreshTeam() {
    const session = (await client.auth.getSession()).data.session;
    $('login').hidden = !!session;
    $('team-actions').hidden = !session;
    $('team-user').textContent = session ? `${session.user.email} 로그인 중` : '';
  }

  // 한 번에 하나씩만 실행하고 결과를 창에 알린다
  async function teamTask(label, task) {
    const buttons = [...$('team').querySelectorAll('button')];
    buttons.forEach((b) => { b.disabled = true; });
    teamSay(`${label} 중…`);
    try { teamSay(await task()); }
    catch (error) {
      console.error(error);
      teamSay(`${label} 실패: ${error.message || '알 수 없는 오류'}`);
    } finally { buttons.forEach((b) => { b.disabled = false; }); }
  }

  if (client) {
    $('team-open').hidden = false;
    $('team-open').addEventListener('click', () => { teamSay(''); $('team').showModal(); refreshTeam(); });
    $('team-close').addEventListener('click', () => $('team').close());
    $('login').addEventListener('submit', (event) => {
      event.preventDefault();
      teamTask('로그인', async () => {
        const { error } = await client.auth.signInWithPassword(
          { email: $('email').value, password: $('password').value });
        $('password').value = '';
        if (error) throw error;
        await refreshTeam();
        return '로그인했습니다.';
      });
    });
    $('team-logout').addEventListener('click', () => teamTask('로그아웃', async () => {
      await client.auth.signOut();
      await refreshTeam();
      return '로그아웃했습니다.';
    }));
    $('team-pull').addEventListener('click', () => teamTask('받기', async () => {
      const remote = await Sync.pull(client);
      if (!remote) return '팀 자료가 아직 없습니다. 팀원 명단에 등록됐는지도 확인해 주세요.';
      const project = current();
      if (!confirm(`'${project.name}' 프로젝트를 팀 자료로 바꿀까요?${unsaved(project)}`)) return '받기를 취소했습니다.';
      await Sync.syncPhotos(client, Photos);
      Object.assign(project, { rows: remote.rows, history: remote.history, version: remote.version, dirty: false });
      show(project, false);
      save();
      return `팀 자료 ${remote.rows.length}곳을 받았습니다.`;
    }));
    $('team-push').addEventListener('click', () => teamTask('올리기', async () => {
      if (isSample) return '가상 자료는 팀에 올리지 않습니다.';
      if (!data.rows.length) return '올릴 자료가 없습니다.';
      if (!confirm(`팀 자료를 이 화면의 ${data.rows.length}곳으로 바꾸고, 이 기기의 새 현장사진도 올립니다. 계속할까요?`)) return '올리기를 취소했습니다.';
      const version = await Sync.push(client, data, data.version);
      if (!version) return '다른 사람이 먼저 올렸습니다. 필요하면 엑셀로 내보낸 뒤 팀 자료를 받아 주세요.';
      data.version = version;
      data.dirty = false;
      save();
      await Sync.syncPhotos(client, Photos, { upload: true });
      render(false);
      renderDetail();
      return '팀에 올렸습니다.';
    }));
  }

  show(current(), false);
  save();
  restoreDraft();
  guard();
})();
