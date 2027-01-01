// 엑셀 행을 시설물 자료로 바꾸고 검색·필터하는 부분 (화면과 분리)
(function (root) {
  const COLUMNS = ['시설물명', '종류', '주소', '위도', '경도', '관리주체',
    '연장(m)', '높이(m)', '형식', '준공연도', '최근점검일', '등급', '주요손상', '조사상태'];
  const HISTORY_COLUMNS = ['시설물명', '점검일', '점검종류', '등급', '주요손상', '비고'];
  const HISTORY_SHEET = '점검이력';

  // 여행 프로젝트(kind: 'travel'): 이름 열은 저장할 때 '시설물명', 엑셀에서는 '장소명'. 방문 기록은 장소마다 한 건
  const TRAVEL_COLUMNS = ['시설물명', '종류', '주소', '위도', '경도', '메모', '영업시간', '예상비용',
    '방문일', '별점', '한줄평'];
  const ALL_COLUMNS = [...new Set([...COLUMNS, ...TRAVEL_COLUMNS])];
  const TYPE_COLORS = { '관광지': '#1b7f3b', '맛집': '#e8590c', '카페': '#8b5e34', '숙소': '#6741d9', '기타': '#3b82c4' };
  const columnsFor = (project) => (project && project.kind === 'travel' ? TRAVEL_COLUMNS : COLUMNS);

  const GRADE_COLORS = { A: '#1b7f3b', B: '#3b82c4', C: '#d99a00', D: '#e8590c', E: '#c92a2a' };
  const NO_GRADE_COLOR = '#777777';

  // 엑셀 날짜 셀은 Date로 들어온다 (SheetJS는 UTC 기준)
  function text(v) {
    if (v === undefined || v === null) return '';
    if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : v.toISOString().slice(0, 10);
    return String(v).trim();
  }

  // 열 이름의 공백을 없애고 값은 모두 글자로 바꾼다. 양식에 없는 열도 남긴다.
  function cleanRows(rows) {
    return rows.map((row) => Object.fromEntries(
      Object.entries(row).map(([key, value]) => [key.replace(/\s/g, ''), text(value)])));
  }

  function normalizeGrade(value) {
    const grade = text(value).toUpperCase().replace(/등급$/, '').trim();
    return GRADE_COLORS[grade] ? grade : '';
  }

  function coordinate(value, min, max) {
    const s = text(value);
    if (s === '') return null;
    const n = Number(s);
    return Number.isFinite(n) && n >= min && n <= max ? n : null;
  }

  // 국내 범위를 벗어난 좌표(위도·경도 뒤바뀜 등)는 좌표 없음으로 처리. world(여행)는 전 세계를 받는다
  function position(lat, lng, world) {
    const a = world ? coordinate(lat, -90, 90) : coordinate(lat, 33, 39);
    const b = world ? coordinate(lng, -180, 180) : coordinate(lng, 124, 132);
    return a !== null && b !== null ? [a, b] : null;
  }

  // 국내 지도 앱으로 길을 찾을 곳인지. 범위 안이라도 대마도·규슈는 해외다
  function isDomestic([lat, lng]) {
    return !!position(lat, lng) && !(lng > 129.1 && lat < 34.75) && !(lng > 129.6 && lat < 35.5);
  }

  // 해외 길찾기: 아이폰은 애플지도, 그 밖은 구글지도. 출발지를 빼면 현재 위치에서 출발한다
  const worldLink = ([lat, lng], apple) => (apple
    ? `https://maps.apple.com/directions?destination=${lat},${lng}`
    : `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`);

  // item.row는 원본 행을 가리키므로 위치를 고치면 row도 함께 고친다
  function parseRows(rows, history = [], world = false) {
    const byName = new Map();
    for (const original of history) {
      const [record] = cleanRows([original]);
      // 편집할 때 원본을 찾기 위한 연결 (화면에는 안 나온다)
      Object.defineProperty(record, 'source', { value: original });
      const name = record['시설물명'];
      if (!name) continue;
      if (!byName.has(name)) byName.set(name, []);
      byName.get(name).push(record);
    }
    for (const list of byName.values()) {
      list.sort((a, b) => text(b['점검일']).localeCompare(text(a['점검일'])));
    }

    const items = [];
    const seen = new Set();
    const duplicates = new Set();
    let skipped = 0;
    for (const row of rows) {
      const item = { row };
      for (const col of ALL_COLUMNS) item[col] = text(row[col]);
      const name = item['시설물명'];
      if (!name) { skipped++; continue; }
      if (seen.has(name)) duplicates.add(name);
      seen.add(name);
      item['등급'] = normalizeGrade(item['등급']);
      item.position = position(item['위도'], item['경도'], world);
      item.history = byName.get(name) || [];
      items.push(item);
    }
    return { items, skipped, duplicates: [...duplicates] };
  }

  // ---- 데스크 자료수집 자료 ----
  // book: { 시트이름: 행 배열 } (열 이름은 cleanRows를 거쳐 공백이 없다)
  const DESK = { info: '1-1.시설물정보(데스크용)', coords: '1-2.시점·종점좌표',
    history: '2.점검·진단이력(원문)', damages: '3.전차손상이력' };
  const sheetKey = (name) => name.replace(/\s/g, '');

  const letterGrade = (value) => {
    const found = /\(\s*([a-eA-E])\s*\)/.exec(text(value));
    return found ? found[1].toUpperCase() : normalizeGrade(value);
  };
  const firstDate = (value) => {
    const found = /(\d{4})\s*\.\s*(\d{1,2})\s*\.\s*(\d{1,2})/.exec(text(value));
    return found ? `${found[1]}-${found[2].padStart(2, '0')}-${found[3].padStart(2, '0')}` : text(value);
  };
  const facilityType = (value) => (/사면|비탈/.test(value) ? '절토사면' : /옹벽|석축/.test(value) ? '옹벽' : '');
  const topDamages = (rows) => {
    const counts = new Map();
    for (const row of rows) {
      const name = text(row['손상명']);
      if (name) counts.set(name, (counts.get(name) || 0) + 1);
    }
    return [...counts].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name, n]) => `${name} ${n}`).join(', ');
  };

  // 전차 이력만: 정밀안전점검·성능평가가 있으면 그것을, 없으면 정기안전점검을. 종류별 최근 한 건
  function previousOnly(records) {
    const latest = new Map();
    for (const record of records) {
      const kind = record['점검종류'].replace(/\s/g, '');
      const type = /성능평가/.test(kind) ? '성능평가' : /정밀(안전)?점검/.test(kind) ? '정밀안전점검'
        : /정기(안전)?점검/.test(kind) ? '정기안전점검' : '';
      if (type && (!latest.has(type) || record['점검일'] > latest.get(type)['점검일'])) {
        latest.set(type, { ...record, '점검종류': type });
      }
    }
    if (latest.size > 1) latest.delete('정기안전점검');
    return [...latest.values()];
  }

  function deskFacility(values, coords, history, damages) {
    const name = text(values['시설물명']);
    const pick = (...keys) => keys.map((k) => text(values[k])).find(Boolean) || '';
    const gradeKey = Object.keys(values).find((k) => /^(안전)?등급/.test(k));
    const records = history.map((row) => ({ '시설물명': name,
      '점검일': firstDate(row['점검기간']), '점검종류': text(row['점검종류']),
      '등급': letterGrade(row['평가등급'] || row['등급']), '주요손상': '',
      '비고': text(row['점검결과']) }));
    // 시점·종점이 모두 있으면 가운데를 지도 위치로 쓴다
    const points = coords.map((c) => position(c['위도'], c['경도'])).filter(Boolean);
    const middle = (i) => (points.length
      ? (points.reduce((sum, p) => sum + p[i], 0) / points.length).toFixed(6) : '');
    const facility = {
      '시설물명': name,
      '종류': facilityType(`${pick('시설물구분', '종류')} ${name}`),
      '주소': pick('주소', '소재지', '행정구역', '위치'),
      '위도': middle(0), '경도': middle(1),
      '관리주체': pick('관리주체'),
      '연장(m)': pick('연장', '연장(m)'),
      '높이(m)': pick('지면노출높이', '높이', '높이(m)', '최대높이'),
      '형식': pick('옹벽형식', '사면형식', '비탈면형식', '형식'),
      '준공연도': pick('준공년도', '준공연도', '준공').replace(/년$/, ''),
      '최근점검일': records.map((r) => r['점검일']).filter((d) => /^\d{4}-/.test(d)).sort().pop() || '',
      '등급': letterGrade(gradeKey ? values[gradeKey] : ''),
      '주요손상': topDamages(damages),
      '조사상태': '',
    };
    return { facility, records: previousOnly(records) };
  }

  // 데스크 자료가 아니면 null
  function fromDesk(book) {
    const sheets = Object.fromEntries(Object.entries(book).map(([k, v]) => [sheetKey(k), v]));
    const found = [];
    if (sheets[DESK.info]) {
      // 시설물 하나짜리 정리 파일
      const values = Object.fromEntries(sheets[DESK.info]
        .map((row) => [sheetKey(text(row['항목'])), row['값']]));
      found.push(deskFacility(values, sheets[DESK.coords] || [],
        sheets[DESK.history] || [], sheets[DESK.damages] || []));
    } else {
      // 여러 시설물을 모은 총괄 파일
      const list = sheets['시설물'];
      if (!list || !list.length || !('시설물' in list[0])) return null;
      const of = (sheet, name) => (sheets[sheet] || []).filter((row) => text(row['시설물']) === name);
      for (const row of list) {
        const name = text(row['시설물']);
        if (name) found.push(deskFacility({ ...row, '시설물명': name }, [],
          of('점검이력', name), of('손상현황', name)));
      }
    }
    return { rows: found.map((f) => f.facility).filter((f) => f['시설물명']),
      history: found.flatMap((f) => (f.facility['시설물명'] ? f.records : [])) };
  }

  // 전차자료정리 JSON을 정리 파일과 같은 모양으로 바꾼다
  function deskBookFromJson(data) {
    if (!data || !data.facility_info) return null;
    const rows = (list) => cleanRows(Array.isArray(list) ? list : []);
    const info = { '시설물명': data.facility, ...data.facility_info };
    return {
      [DESK.info]: cleanRows(Object.entries(info).map(([k, v]) => ({ '항목': k, '값': v }))),
      [DESK.coords]: rows(Object.values(data.facility_coords || {})),
      [DESK.history]: rows(data.inspection_history),
      [DESK.damages]: rows(data.prior_damages),
    };
  }

  // grades: 보여줄 등급의 Set ('' = 등급없음), 비어 있으면 전체
  function filterItems(items, { query = '', type = '', grades = new Set() } = {}) {
    const q = query.trim().toLowerCase();
    return items.filter((item) =>
      (!type || item['종류'] === type) &&
      (!grades.size || grades.has(item['등급'])) &&
      (!q || ['시설물명', '주소', '관리주체', '형식', '주요손상']
        .some((col) => item[col].toLowerCase().includes(q))));
  }

  // 직선거리(km). 좌표는 [위도, 경도]
  function distance(a, b) {
    const rad = (d) => d * Math.PI / 180;
    const h = Math.sin(rad(b[0] - a[0]) / 2) ** 2 +
      Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(rad(b[1] - a[1]) / 2) ** 2;
    return 2 * 6371 * Math.asin(Math.sqrt(h));
  }

  function pathLength(points, cost) {
    return points.slice(1).reduce((sum, p, i) => sum + cost(points[i], p), 0);
  }

  // 가까운 곳부터 잇고, 구간을 뒤집어 짧아지면 바꾼다(2-opt). end가 있으면 그곳에서 끝난다.
  function order(start, items, end, cost) {
    const rest = [...items];
    let route = [];
    let here = start;
    while (rest.length) {
      let best = 0;
      for (let i = 1; i < rest.length; i++) {
        if (cost(here, rest[i].position) < cost(here, rest[best].position)) best = i;
      }
      const [next] = rest.splice(best, 1);
      route.push(next);
      here = next.position;
    }
    // 구간을 뒤집었을 때의 차이만 계산한다 (전체 길이를 매번 더하면 200곳에서 화면이 멈춘다).
    // 가는 길과 오는 길의 값이 다를 수 있어, 앞뒤 방향의 누적값을 따로 둔다
    const count = route.length;
    const ahead = new Array(count);
    const back = new Array(count);
    let slack = 0;
    const total = () => {
      ahead[0] = 0;
      back[0] = 0;
      for (let k = 1; k < count; k++) {
        ahead[k] = ahead[k - 1] + cost(route[k - 1].position, route[k].position);
        back[k] = back[k - 1] + cost(route[k].position, route[k - 1].position);
      }
      // 길이 없는 곳의 아주 큰 값이 섞여도 반올림 오차로 끝없이 돌지 않게 한다
      slack = count ? 1e-7 + (ahead[count - 1] + back[count - 1]) * 1e-12 : 0;
    };
    total();
    let improved = true;
    while (improved) {
      improved = false;
      for (let i = 0; i < count - 1; i++) {
        const before = i ? route[i - 1].position : start;
        for (let j = i + 1; j < count; j++) {
          const first = route[i].position;
          const last = route[j].position;
          const after = j < count - 1 ? route[j + 1].position : end;
          const gain = cost(before, first) - cost(before, last)
            + (after ? cost(last, after) - cost(first, after) : 0)
            + (ahead[j] - ahead[i]) - (back[j] - back[i]);
          if (gain > slack) {
            route = [...route.slice(0, i), ...route.slice(i, j + 1).reverse(), ...route.slice(j + 1)];
            total();
            improved = true;
          }
        }
      }
    }
    return route;
  }

  // returnHome: 매일 출발지에서 나가 돌아온다. 아니면 전날 마지막 장소에서 이어 간다.
  // cost(a, b): 순서를 정할 때 쓰는 값 (기본은 직선거리, 도로 경로에서는 운전 시간)
  function planRoute(start, items, { perDay = 3, returnHome = true, cost = distance } = {}) {
    const size = Math.max(1, Math.floor(perDay) || 1);
    const all = order(start, items.filter((i) => i.position), returnHome ? start : null, cost);
    const days = [];
    let from = start;
    for (let i = 0; i < all.length; i += size) {
      let chunk = all.slice(i, i + size);
      if (returnHome) chunk = order(start, chunk, start, cost);
      const day = makeDay(from, chunk, start, returnHome);
      days.push(day);
      from = returnHome ? start : chunk[chunk.length - 1].position;
    }
    return days;
  }

  function makeDay(from, chunk, start, returnHome) {
    let here = from;
    const stops = chunk.map((item) => {
      const km = distance(here, item.position);
      here = item.position;
      return { item, km };
    });
    const backKm = returnHome ? distance(here, start) : 0;
    return { from, stops, backKm, totalKm: stops.reduce((s, x) => s + x.km, backKm) };
  }

  // 일차별 대상을 사람이 정한 경우: 일차 구성은 두고 그 안의 순서만 다시 정한다. 빈 일차는 없앤다
  function planDays(start, groups, { returnHome = true, cost = distance } = {}) {
    let from = start;
    return groups.filter((group) => group && group.length).map((group) => {
      const chunk = order(from, group, returnHome ? start : null, cost);
      const day = makeDay(from, chunk, start, returnHome);
      from = returnHome ? start : chunk[chunk.length - 1].position;
      return day;
    });
  }

  // 짠 일정을 저장할 모양으로. 주소로 찾은 좌표는 남기지 않으며(브이월드 조건),
  // 그런 곳을 지나는 일차는 도로선도 빼고 다시 받는다
  function packPlan(days, startByAddress) {
    return days.map(({ stops, backKm, backMin, totalKm, totalMin, line }) => ({
      backKm, backMin, totalKm, totalMin,
      line: startByAddress || stops.some(({ item }) => item.byAddress) ? undefined : line,
      stops: stops.map(({ item, km, min }) => ({
        name: item['시설물명'], at: item.byAddress ? '' : item.position.join(), km, min })),
    }));
  }

  // 저장한 일정을 지금 목록에 맞춰 되살린다. 없어지거나 위치가 바뀐 곳이 있으면 null
  function unpackPlan(saved, items, start, returnHome) {
    let from = start;
    const days = [];
    for (const day of saved) {
      const stops = [];
      for (const { name, at, km, min } of day.stops) {
        const item = items.find((i) => i['시설물명'] === name);
        if (!item || !item.position || (at && at !== item.position.join())) return null;
        stops.push({ item, km, min });
      }
      if (!stops.length) return null;
      days.push({ ...day, from, stops });
      from = returnHome ? start : stops[stops.length - 1].item.position;
    }
    return days;
  }

  // 네이버지도 앱 길찾기. 출발지(slat·slng)를 빼면 앱이 현재 위치에서 출발한다.
  // 경유 5곳 + 도착 1곳까지라 긴 일정은 여러 개로 나눈다
  function naverRoutes(stops, appname) {
    const part = (key, { name, position }) =>
      `${key}lat=${position[0]}&${key}lng=${position[1]}&${key}name=${encodeURIComponent(name)}`;
    const links = [];
    for (let i = 0; i < stops.length; i += 6) {
      const chunk = stops.slice(i, i + 6);
      links.push('route/car?' + [...chunk.slice(0, -1).map((p, j) => part(`v${j + 1}`, p)),
        part('d', chunk[chunk.length - 1]), `appname=${encodeURIComponent(appname)}`].join('&'));
    }
    return links;
  }

  // 한 곳 길찾기: 현재 위치에서 목적지까지. 티맵 주소 형식은 공식 문서가 없는 널리 쓰이는 방식이다
  const NAV_APPS = {
    naver: { label: '네이버지도', scheme: 'nmap', package: 'com.nhn.android.nmap', store: '311867728' },
    tmap: { label: '티맵', scheme: 'tmap', package: 'com.skt.tmap.ku', store: '431589174' },
  };
  function navLink(app, { name, position }, appname, android) {
    const { scheme, package: id } = NAV_APPS[app];
    const title = encodeURIComponent(name);
    const path = app === 'tmap'
      ? `route?goalname=${title}&goalx=${position[1]}&goaly=${position[0]}`
      : `route/car?dlat=${position[0]}&dlng=${position[1]}&dname=${title}&appname=${encodeURIComponent(appname)}`;
    // 안드로이드의 intent 주소는 앱이 없으면 스스로 Play 스토어로 간다
    return android ? `intent://${path}#Intent;scheme=${scheme};action=android.intent.action.VIEW;`
      + `category=android.intent.category.BROWSABLE;package=${id};end` : `${scheme}://${path}`;
  }

  // ---- 프로젝트 ----
  const DEFAULT_PROJECT = 'default';
  const newProject = (name, id) => ({ id, name, rows: [], history: [], dirty: false });

  // saved: 프로젝트 저장값, legacy: 프로젝트가 없던 때의 저장값(행 배열 또는 {rows, history})
  function loadStore(saved, legacy) {
    if (saved && Array.isArray(saved.projects) && saved.projects.length) {
      const found = saved.projects.some((p) => p.id === saved.currentId);
      return { currentId: found ? saved.currentId : saved.projects[0].id, projects: saved.projects };
    }
    const first = newProject('기본 프로젝트', DEFAULT_PROJECT);
    if (Array.isArray(legacy)) first.rows = cleanRows(legacy);
    else if (legacy && Array.isArray(legacy.rows)) Object.assign(first, legacy);
    return { currentId: DEFAULT_PROJECT, projects: [first] };
  }

  // 사진은 시설물명으로 연결한다. 기본 프로젝트는 예전 사진이 이어지도록 이름만 쓴다.
  const SEPARATOR = '\u001f';
  const photoKey = (projectId, name) =>
    (projectId === DEFAULT_PROJECT ? name : projectId + SEPARATOR + name);
  const inProject = (key, projectId) => (projectId === DEFAULT_PROJECT
    ? !key.includes(SEPARATOR) : key.startsWith(projectId + SEPARATOR));

  // ---- 편집 ----
  const nameUsed = (project, name, except) =>
    project.rows.some((r) => r !== except && text(r['시설물명']) === name);

  // row가 null이면 새 시설물. 문제가 있으면 { error }
  function saveFacility(project, row, values) {
    const next = {};
    for (const col of columnsFor(project)) next[col] = text(values[col]);
    const noun = project.kind === 'travel' ? '장소' : '시설물';
    const name = next['시설물명'];
    if (!name) return { error: `${noun}명을 입력해 주세요.` };
    const oldName = row ? text(row['시설물명']) : '';
    if (name !== oldName && nameUsed(project, name, row)) return { error: project.kind === 'travel' ? '같은 이름의 장소가 있습니다.' : `같은 이름의 ${noun}이 있습니다.` };
    const world = project.kind === 'travel';
    if ((next['위도'] || next['경도']) && !position(next['위도'], next['경도'], world)) {
      return { error: `좌표를 확인해 주세요. ${world ? '위도 -90~90, 경도 -180~180' : '위도 33~39, 경도 124~132'}이며 둘 다 적거나 둘 다 비웁니다.` };
    }
    if ('등급' in next) next['등급'] = normalizeGrade(next['등급']);

    // 앱에서 고친 열을 적어 둔다 (파일을 다시 올릴 때 남길 수 있게)
    const before = (row && project.edits && project.edits[oldName]) || {};
    const changed = row ? columnsFor(project).filter((col) => col !== '시설물명'
      && (col === '등급' ? normalizeGrade(row[col]) : text(row[col])) !== next[col]) : [];
    if (changed.includes('위도') || changed.includes('경도')) changed.push('위도', '경도');
    const mark = { ...before, cols: [...new Set([...(before.cols || []), ...changed])],
      added: !!(before.added || !row || name !== oldName) };

    const target = row || {};
    // 같은 이름이 또 있으면 이력은 남은 쪽에 둔다
    const moveHistory = oldName && oldName !== name && !nameUsed(project, oldName, row);
    Object.assign(target, next);
    if (!row) project.rows.push(target);
    if (moveHistory) {
      for (const record of project.history) {
        if (text(record['시설물명']) === oldName) record['시설물명'] = name;
      }
    }
    if (mark.cols.length || mark.added || mark.history) {
      project.edits = { ...project.edits, [name]: mark };
      if (moveHistory) delete project.edits[oldName];
    }
    project.dirty = true;
    return { row: target, oldName: moveHistory ? oldName : '', name };
  }

  // 이력과 사진까지 지워야 하면 removedName을 돌려준다
  function deleteFacility(project, row) {
    const name = text(row['시설물명']);
    const shared = nameUsed(project, name, row);
    project.rows.splice(project.rows.indexOf(row), 1);
    if (!shared) project.history = project.history.filter((r) => text(r['시설물명']) !== name);
    if (!shared && project.edits) delete project.edits[name];
    project.dirty = true;
    return { removedName: shared ? '' : name };
  }

  function saveHistory(project, record, name, values) {
    const next = { '시설물명': name };
    for (const col of HISTORY_COLUMNS.slice(1)) next[col] = text(values[col]);
    if (!next['점검일'] && !next['점검종류']) return { error: '점검일이나 점검종류를 입력해 주세요.' };
    next['등급'] = normalizeGrade(next['등급']);
    if (record) Object.assign(record, next); else project.history.push(next);
    project.dirty = true;
    return {};
  }

  // 시설물과 점검 이력을 한 번에 저장한다. 문제가 있으면 아무것도 바꾸지 않는다.
  // entries: [{ record(새 이력이면 null), values, changed, removed }]
  function saveAll(project, row, values, entries) {
    const filled = (v) => HISTORY_COLUMNS.slice(1).some((c) => text(v[c]));
    const todo = entries.filter((e) => (e.record ? e.changed || e.removed : !e.removed && filled(e.values)));
    if (todo.some((e) => !e.removed && !text(e.values['점검일']) && !text(e.values['점검종류']))) {
      return { error: '점검 이력에는 점검일이나 점검종류를 입력해 주세요.' };
    }
    const result = saveFacility(project, row, values);
    if (result.error) return result;
    for (const entry of todo) {
      if (entry.removed) deleteHistory(project, entry.record);
      // 기존 이력의 시설물명은 saveFacility가 이미 맞춰 두었다
      else saveHistory(project, entry.record,
        entry.record ? entry.record['시설물명'] : result.name, entry.values);
    }
    if (todo.length) {
      project.edits = { ...project.edits,
        [result.name]: { cols: [], ...(project.edits || {})[result.name], history: true } };
    }
    return result;
  }

  function deleteHistory(project, record) {
    project.history.splice(project.history.indexOf(record), 1);
    project.dirty = true;
  }

  // ---- 차량 경로 (OpenStreetMap 길찾기 서버, 실시간 교통 미반영) ----
  const ROAD_SERVER = 'https://routing.openstreetmap.de/routed-car';
  const ROAD_LIMIT = 90;
  const lonLat = (points) => points.map(([lat, lng]) => `${lng},${lat}`).join(';');

  // get(url)은 응답 JSON을 돌려준다
  async function roadCost(points, get) {
    const body = await get(`${ROAD_SERVER}/table/v1/driving/${lonLat(points)}?annotations=duration`);
    if (body.code !== 'Ok') throw new Error(body.code);
    const index = new Map(points.map((p, i) => [p.join(), i]));
    // 길이 없는 곳(섬 등)은 아주 먼 값으로 둔다
    return (a, b) => body.durations[index.get(a.join())][index.get(b.join())] ?? 1e9;
  }

  // 지나는 순서대로 준 지점들의 도로 경로: 구간별 거리(km)·시간(분)과 선
  async function roadRoute(points, get) {
    const body = await get(
      `${ROAD_SERVER}/route/v1/driving/${lonLat(points)}?overview=full&geometries=geojson`);
    if (body.code !== 'Ok') throw new Error(body.code);
    const route = body.routes[0];
    return {
      legs: route.legs.map((leg) => ({ km: leg.distance / 1000, min: leg.duration / 60 })),
      line: route.geometry.coordinates.map(([lng, lat]) => [lat, lng]),
    };
  }

  // 일정의 직선거리를 도로 거리·시간으로 바꾼다
  async function toRoad(days, start, returnHome, get) {
    for (const day of days) {
      const points = [day.from, ...day.stops.map((s) => s.item.position)];
      if (returnHome) points.push(start);
      const { legs, line } = await roadRoute(points, get);
      day.stops.forEach((stop, i) => Object.assign(stop, legs[i]));
      const back = returnHome ? legs[legs.length - 1] : { km: 0, min: 0 };
      day.backKm = back.km;
      day.backMin = back.min;
      day.totalKm = legs.reduce((sum, leg) => sum + leg.km, 0);
      day.totalMin = legs.reduce((sum, leg) => sum + leg.min, 0);
      day.line = line;
    }
    return days;
  }

  // ---- 백업 파일: 첫 줄은 프로젝트 자료, 다음 줄부터 사진 한 장씩 ----
  const backupHeader = (store, start, photoCount, savedAt) => ({ app: 'facility-map', version: 1,
    savedAt, currentId: store.currentId, start, photoCount, projects: store.projects });

  function readBackupHeader(line) {
    let header = null;
    try { header = JSON.parse(line); } catch { /* 아래에서 알린다 */ }
    const valid = header && header.app === 'facility-map' && header.version === 1
      && Array.isArray(header.projects) && header.projects.length
      && header.projects.every((p) => p && typeof p.id === 'string' && p.id && !p.id.includes(SEPARATOR)
        && typeof p.name === 'string' && Array.isArray(p.rows) && Array.isArray(p.history));
    if (!valid) throw new Error('시설물 지도 백업 파일이 아닙니다.');
    return header;
  }

  // 같은 프로젝트(id)는 백업 내용으로 바꾸고, 나머지는 그대로 둔다
  function mergeBackup(projects, incoming, suffix = ' (백업)') {
    const result = [...projects];
    for (const project of incoming) {
      const at = result.findIndex((p) => p.id === project.id);
      let name = project.name;
      while (result.some((p, i) => i !== at && p.name === name)) name += suffix;
      const next = { ...project, name };
      if (at < 0) result.push(next); else result[at] = next;
    }
    return result;
  }

  // 프로젝트 id를 바꾼 사본 (사진의 시설물 열쇠도 함께). 기기마다 있는 '기본 프로젝트'를 보낼 때,
  // 받는 쪽의 기본 프로젝트를 덮어쓰지 않게 하고 되돌려 받으면 원래 자리로 돌린다
  function moveProject(project, photos, id) {
    const name = (key) => (project.id === DEFAULT_PROJECT ? key : key.slice(project.id.length + 1));
    const { shareId, ...rest } = project;
    return { project: { ...rest, id }, photos: photos.map((p) => ({ ...p, facility: photoKey(id, name(p.facility)) })) };
  }

  // ---- 여행 장소 표 ----
  // '장소명' 열이 있으면 여행 양식이다. force: 여행 프로젝트에 올릴 때는 '시설물명'·'이름' 열도 장소명으로 읽는다.
  // 양식의 '예시)' 행은 넣지 않는다
  function fromTravel(rows, force) {
    // 시설물 조사에만 있는 열이 있으면 여행 프로젝트에서도 장소로 읽지 않는다
    const facility = ['관리주체', '등급', '연장(m)', '높이(m)', '준공연도', '조사상태'];
    if (!rows.length || !('장소명' in rows[0] || (force && !facility.some((col) => col in rows[0])))) return null;
    return rows.map(({ '장소명': place, '이름': other, ...rest }) =>
      ({ ...rest, '시설물명': text(place) || text(rest['시설물명']) || text(other) }))
      .filter((row) => !row['시설물명'].startsWith('예시)'));
  }
  const travelSheetRow = ({ '시설물명': name, ...rest }) => ({ '장소명': name, ...rest });

  // 파일을 다시 올릴 때 합치기. project.edits = { 이름: { cols: 앱에서 고친 열, added, history } }
  // 같은 이름은 파일의 채워진 값으로 고치고 빈 칸은 앱의 값을 둔다. keep이면 앱에서 고치거나 더한 것은 남긴다.
  // partial(추가·고치기): 파일에 없는 곳도 모두 남긴다. 아니면 목록은 파일을 따른다.
  // conflicts는 앱에서 손댄 것이 파일과 다른 곳의 수. 원래 자료는 바꾸지 않는다
  function mergeImport(project, file, { keep = false, partial = false } = {}) {
    const { rows, history = [], edits = {} } = project;
    const nameOf = (r) => text(r['시설물명']);
    const of = (list, name) => list.filter((r) => nameOf(r) === name);
    const same = (a, b) => JSON.stringify(a.map((r) => HISTORY_COLUMNS.map((c) => text(r[c]))))
      === JSON.stringify(b.map((r) => HISTORY_COLUMNS.map((c) => text(r[c]))));
    const result = partial ? [...rows] : [];
    const names = new Set();
    const touched = new Set();
    const marks = partial ? { ...edits } : {};
    let added = 0;
    let updated = 0;
    for (const row of file.rows) {
      const name = nameOf(row);
      if (!name) { if (!partial) result.push(row); continue; }
      names.add(name);
      const filled = Object.fromEntries(Object.entries(row).filter(([, value]) => text(value) !== ''));
      const at = result.findIndex((r) => nameOf(r) === name);
      const prev = partial ? result[at] : rows.find((r) => nameOf(r) === name);
      if (!prev) { result.push(filled); added++; continue; }
      updated++;
      const next = { ...prev, ...filled };
      // 주소가 바뀌었는데 좌표가 없으면 예전 좌표는 맞지 않는다
      if (!filled['위도'] && !filled['경도'] && filled['주소'] && text(prev['주소'])
        && text(filled['주소']) !== text(prev['주소'])) Object.assign(next, { '위도': '', '경도': '' });
      const mine = edits[name];
      for (const col of (mine && mine.cols) || []) {
        if (text(prev[col]) === text(next[col])) continue;
        touched.add(name);
        if (keep) next[col] = prev[col];
      }
      if (keep && mine) marks[name] = mine; else delete marks[name];
      if (partial) result[at] = next; else result.push(next);
    }
    // 앱에서 더한 곳이 파일에 없는 경우 (partial은 이미 남아 있다)
    for (const row of partial ? [] : rows) {
      const name = nameOf(row);
      if (names.has(name) || !(edits[name] && edits[name].added)) continue;
      touched.add(name);
      if (!keep) continue;
      result.push(row);
      names.add(name);
      marks[name] = edits[name];
    }
    // partial: 파일에 없는 곳의 이력은 그대로 둔다
    const records = partial ? history.filter((r) => !names.has(nameOf(r))) : [];
    for (const name of names) {
      const mine = of(history, name);
      const theirs = of(file.history, name);
      if (edits[name] && edits[name].history && !same(mine, theirs)) {
        touched.add(name);
        if (keep) marks[name] = edits[name];
        records.push(...(keep ? mine : theirs));
      } else records.push(...(theirs.length ? theirs : mine));
    }
    return { rows: result, history: records, edits: marks, added, updated, conflicts: touched.size };
  }

  // ---- 주소로 위치 찾기 (브이월드 지오코더) ----
  const cleanAddress = (address) => String(address || '').trim().replace(/\s*(일원|일대)$/, '');

  // 찾으면 [위도, 경도], 없으면 null, 인증키 등의 문제는 오류
  function readGeocode(body) {
    const response = body && body.response;
    if (response && response.status === 'OK') {
      return position(response.result.point.y, response.result.point.x);
    }
    if (response && response.status === 'NOT_FOUND') return null;
    throw new Error((response && response.error && response.error.text) || '브이월드 응답을 읽지 못했습니다.');
  }

  const api = { moveProject, cleanAddress, readGeocode, backupHeader, readBackupHeader, mergeBackup, ROAD_LIMIT, roadCost, toRoad, DEFAULT_PROJECT, newProject, loadStore, photoKey, inProject,
    saveFacility, deleteFacility, saveHistory, deleteHistory, saveAll, distance, planRoute, planDays, packPlan, unpackPlan, naverRoutes, navLink, NAV_APPS, COLUMNS, HISTORY_COLUMNS, HISTORY_SHEET, GRADE_COLORS, NO_GRADE_COLOR,
    cleanRows, normalizeGrade, position, isDomestic, worldLink, parseRows, filterItems,
    fromDesk, deskBookFromJson,
    TRAVEL_COLUMNS, TYPE_COLORS, columnsFor, fromTravel, travelSheetRow, mergeImport };
  if (typeof module !== 'undefined') module.exports = api;
  else root.Facility = api;
})(this);
