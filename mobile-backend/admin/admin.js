'use strict';

const el = (id) => document.getElementById(id);
const roleLabels = { parent: 'Bố mẹ', manager: 'Chủ đội xe', driver: 'Tài xế', legacy: 'Chưa gán vai trò' };
const dates = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'medium', timeStyle: 'short' });
const numbers = new Intl.NumberFormat('vi-VN');
let page = 1;
let pages = 1;
let filter = {};
let listRequest;
let detailRequest;
let analyticsRequest;
let analytics;
let workspacesRequest;
let workspacePage = 1;
let workspacePages = 1;
let workspaceFilter = {};
let chartType = 'study';
const views = { dashboard: 'open-accounts', workspaces: 'open-workspaces', analytics: 'open-analytics' };
const groupLabels = { family: 'Gia đình', fleet: 'Đội xe' };
const deviceStates = { online: 'Đang trực tuyến', offline: 'Mất tín hiệu', waiting: 'Chờ ghép' };
const chartTypes = {
    study: {
        title: 'Sự kiện theo ngày',
        bars: [['phones', 'Thấy điện thoại'], ['away', 'Rời vùng học']],
        metrics: [['requests', 'Lượt xin phép'], ['returned', 'Lượt quay lại']],
        relatedTitle: 'Xử lý yêu cầu xin phép',
        related: [['approved', 'Đã duyệt'], ['declined', 'Từ chối']],
        note: 'Mỗi chỉ số đếm theo thời điểm sự kiện được ghi nhận.',
    },
    driver: {
        title: 'Cảnh báo theo ngày',
        bars: [['early', 'Dấu hiệu sớm'], ['high', 'Cảnh báo cao']],
        metrics: [['highShare', 'Tỷ lệ cảnh báo cao'], ['rests', 'Đã bắt đầu nghỉ']],
        relatedTitle: 'Theo dõi sau cảnh báo',
        related: [['continued', 'Xe tiếp tục chạy sau yêu cầu dừng'], ['interrupted', 'Nghỉ bị gián đoạn']],
        note: 'Tỷ lệ cảnh báo cao tính trên tổng số cảnh báo đã ghi nhận.',
    },
};

function node(tag, content, className) {
    const element = document.createElement(tag);
    if (content != null) element.textContent = content;
    if (className) element.className = className;
    return element;
}

function message(id, text) {
    el(id).textContent = text || '';
    el(id).hidden = !text;
}

async function api(path, { method = 'GET', body, signal } = {}) {
    const response = await fetch('/admin/api' + path, {
        method, signal, credentials: 'same-origin',
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
    });
    const data = await response.json();
    if (!response.ok) {
        const error = new Error(data.message || 'Chưa tải được dữ liệu.');
        error.status = response.status;
        throw error;
    }
    return data;
}

function showLogin(notice, focus = false) {
    listRequest?.abort();
    detailRequest?.abort();
    analyticsRequest?.abort();
    workspacesRequest?.abort();
    analytics = undefined;
    selectSeries('study');
    el('analytics-days').value = '7';
    for (const view of Object.keys(views)) el(view).hidden = true;
    el('analytics-content').hidden = true;
    el('admin-nav').hidden = true;
    el('workspace-results').replaceChildren();
    el('workspace-summary').replaceChildren();
    el('workspace-filters').reset();
    workspacePage = workspacePages = 1;
    workspaceFilter = {};
    if (el('detail').open) el('detail').close();
    el('detail-body').replaceChildren();
    el('rows').replaceChildren();
    el('dashboard').hidden = true;
    el('current').hidden = true;
    el('startup').hidden = true;
    el('access').hidden = false;
    el('login').reset();
    el('filters').reset();
    filter = {};
    page = pages = 1;
    message('login-error', notice);
    if (focus) el('login-name').focus();
}

function showDashboard(username) {
    el('startup').hidden = true;
    el('access').hidden = true;
    el('admin-nav').hidden = false;
    el('current').hidden = false;
    el('username').textContent = username;
    const view = location.hash.slice(1);
    openView(Object.hasOwn(views, view) ? view : 'dashboard');
}

function openView(view) {
    history.replaceState(null, '', location.pathname + location.search + (view === 'dashboard' ? '' : '#' + view));
    for (const [section, control] of Object.entries(views)) {
        el(section).hidden = section !== view;
        if (section === view) el(control).setAttribute('aria-current', 'page');
        else el(control).removeAttribute('aria-current');
    }
    el(view + '-title').focus({ preventScroll: true });
    if (view === 'analytics') loadAnalytics();
    else if (view === 'workspaces') loadWorkspaces(workspacePage);
    else load(page);
}

function workspaceRow(group) {
    const title = node('button', group.name, 'account-name');
    title.type = 'button';
    title.addEventListener('click', () => showWorkspace(group));
    const identity = node('div');
    identity.append(title, node('span', groupLabels[group.kind] + ' · ' + group.owner, 'contact'));
    const row = node('div', null, 'workspace-row');
    row.append(identity, node('span', `${group.members} thành viên · ${group.vehicles} xe · ${group.online}/${group.devices} thiết bị online`,
        'workspace-summary-line'));
    return row;
}

async function loadWorkspaces(pageNumber = 1) {
    workspacesRequest?.abort();
    const request = new AbortController();
    workspacesRequest = request;
    message('workspace-status', 'Đang tải nhóm…');
    try {
        const params = new URLSearchParams({ ...workspaceFilter, page: pageNumber });
        const data = await api('/workspaces?' + params, { signal: request.signal });
        if (request.signal.aborted) return;
        workspacePage = data.page;
        workspacePages = data.pages;
        el('workspace-summary').replaceChildren(...[
            ['Gia đình', 'families'], ['Đội xe', 'fleets'], ['Xe', 'vehicles'], ['Thiết bị online', 'online'],
        ].map(([label, key]) => stat(label, numbers.format(data.summary[key]))));
        el('workspace-results').replaceChildren(...(data.groups.length
            ? data.groups.map(workspaceRow) : [node('p', 'Không tìm thấy nhóm phù hợp.', 'empty')]));
        el('workspace-count').textContent = `${data.total} nhóm · Trang ${data.page}/${data.pages}`;
        el('workspace-prev').disabled = workspacePage <= 1;
        el('workspace-next').disabled = workspacePage >= workspacePages;
        message('workspace-status', '');
    } catch (error) {
        if (request.signal.aborted) return;
        if (error.status === 401) showLogin(error.message, true);
        else message('workspace-status', error.message);
    }
}

function detailList(title, lines) {
    const box = node('section', null, 'detail-section');
    const list = node('ul');
    list.append(...lines.map(line => node('li', line)));
    box.append(node('h3', title), lines.length ? list : node('p', 'Chưa có dữ liệu.', 'analytics-note'));
    return box;
}

async function showWorkspace(group) {
    detailRequest?.abort();
    const request = new AbortController();
    detailRequest = request;
    el('detail-title').textContent = group.name;
    const body = el('detail-body');
    body.replaceChildren(node('p', 'Đang tải thông tin…'));
    el('detail').showModal();
    try {
        const result = await api('/workspaces/' + group.id, { signal: request.signal });
        if (request.signal.aborted) return;
        const traffic = result.vehicles.map(v => [v.plate, v.driver || 'Chưa phân tài xế', v.active ? 'Đang trong chuyến' : 'Chưa mở chuyến'].join(' · '));
        body.replaceChildren(
            node('p', groupLabels[group.kind] + ' · Chủ nhóm ' + group.owner),
            detailList('Thành viên', result.members.map(m => m.name + ' · ' + roleLabels[m.role])),
            ...(group.kind === 'fleet' ? [detailList('Xe', traffic)] : []),
            detailList('Thiết bị', result.devices.map(d => [d.label, d.plate, deviceStates[d.status],
                d.lastSeenAt ? dates.format(d.lastSeenAt) : ''].filter(Boolean).join(' · '))),
            ...(result.truncated ? [node('p', 'Hiển thị tối đa 100 mục mỗi loại.', 'analytics-note')] : []),
        );
    } catch (error) {
        if (request.signal.aborted) return;
        if (error.status === 401) showLogin(error.message, true);
        else body.replaceChildren(node('p', error.message, 'error'));
    }
}

function stat(label, value) {
    const item = node('div');
    item.append(node('dt', label), node('dd', value));
    return item;
}

function chartDate(value) {
    const [, month, day] = value.split('-');
    return Number(day) + '/' + Number(month);
}

function selectSeries(type) {
    chartType = type;
    for (const option of document.querySelectorAll('.segments [data-series]')) {
        option.setAttribute('aria-pressed', String(option.dataset.series === chartType));
    }
    if (analytics) renderAnalytics();
}

function selectChartDay(index) {
    const entry = analytics.daily[index];
    if (!entry) return;
    el('chart-day').value = String(index);
    const buttons = el('chart-columns').children;
    for (const [day, button] of Array.from(buttons).entries()) {
        button.setAttribute('aria-pressed', String(index === day));
    }
    const detail = chartTypes[chartType].bars.map(([key, label]) => label + ' ' + numbers.format(entry[key]));
    el('chart-selection').textContent = detail.join(' · ');
}

function renderAnalytics() {
    const { bars, metrics, title, relatedTitle, related, note } = chartTypes[chartType];
    const { current, previous, daily } = analytics;
    const total = bars.reduce((sum, [key]) => sum + current[key], 0);
    const delta = total - bars.reduce((sum, [key]) => sum + previous[key], 0);
    const share = total ? Math.round(100 * current.high / total) + '%' : '—';
    el('analytics-content').dataset.series = chartType;
    el('analytics-summary').replaceChildren(...[...bars, ...metrics].map(([key, label]) =>
        stat(label, key === 'highShare' ? share : numbers.format(current[key]))));
    el('chart-title').textContent = title;
    el('chart-change').textContent = (delta > 0 ? '+' : '') + numbers.format(delta) + ' lượt so với cùng độ dài kỳ trước';
    el('chart-legend').replaceChildren(...bars.map(([, label]) => node('span', label)));
    el('related-title').textContent = relatedTitle;
    el('related-summary').replaceChildren(...related.map(([key, label]) => stat(label, numbers.format(current[key]))));
    el('related-note').textContent = note;
    el('chart-empty').hidden = total > 0;
    el('chart-visual').hidden = total === 0;
    el('analytics-content').hidden = false;
    if (!total) return;
    const maxCount = Math.max(1, ...daily.flatMap((day) => bars.map(([key]) => day[key])));
    el('chart-columns').replaceChildren(...daily.map((day, index) => {
        const button = node('button', null, 'chart-day-button');
        button.type = 'button';
        button.setAttribute('aria-label', 'Ngày ' + chartDate(day.date));
        button.addEventListener('click', () => selectChartDay(index));
        for (const [key] of bars) {
            const bar = node('span', null, 'chart-bar');
            bar.style.height = (day[key] / maxCount * 100) + '%';
            button.append(bar);
        }
        return button;
    }));
    const positions = [0, Math.floor(daily.length / 2), daily.length - 1];
    el('chart-dates').replaceChildren(...positions.map((index) => node('span', chartDate(daily[index].date))));
    el('chart-day').replaceChildren(...daily.map((day, index) => new Option(chartDate(day.date), index)));
    const latest = daily.findLastIndex((day) => bars.some(([key]) => day[key] > 0));
    selectChartDay(latest);
}

async function loadAnalytics() {
    analyticsRequest?.abort();
    const request = new AbortController();
    analyticsRequest = request;
    analytics = undefined;
    el('analytics-content').hidden = true;
    message('analytics-status', 'Đang tải sự kiện…');
    try {
        const result = await api('/analytics?days=' + el('analytics-days').value, { signal: request.signal });
        if (request.signal.aborted) return;
        analytics = result;
        renderAnalytics();
        message('analytics-status', '');
    } catch (error) {
        if (request.signal.aborted) return;
        if (error.status === 401) showLogin(error.message, true);
        else message('analytics-status', error.message);
    }
}

function renderRow(account) {
    const row = node('tr');
    const identity = node('td');
    const name = node('button', account.name, 'account-name');
    name.type = 'button';
    name.addEventListener('click', () => showDetail(account));
    identity.append(name, node('span', account.email || account.phone || 'Chưa có thông tin liên hệ', 'contact'));
    const role = node('span', roleLabels[account.role], 'role');
    role.dataset.role = account.role;
    const roleCell = node('td');
    roleCell.append(role);
    const date = node('time', dates.format(account.createdAt));
    date.dateTime = new Date(account.createdAt).toISOString();
    const dateCell = node('td');
    dateCell.append(date);
    row.append(identity, roleCell,
        node('td', account.groups ? 'Đã tham gia nhóm' : 'Chưa tham gia nhóm', account.groups ? 'setup ready' : 'setup'),
        dateCell);
    return row;
}

async function load(targetPage = 1) {
    listRequest?.abort();
    const request = new AbortController();
    listRequest = request;
    el('accounts-table').setAttribute('aria-busy', 'true');
    message('list-error', '');
    const params = new URLSearchParams({ ...filter, page: targetPage });
    try {
        const result = await api('/accounts?' + params, { signal: request.signal });
        if (request.signal.aborted) return;
        page = result.page;
        pages = result.pages;
        for (const key of ['total', 'recent', 'inGroup', 'waiting']) {
            el('count-' + key).textContent = numbers.format(result.summary[key]);
        }
        el('rows').replaceChildren(...result.accounts.map(renderRow));
        el('empty').hidden = result.accounts.length > 0;
        const first = (page - 1) * result.pageSize + 1;
        el('results').textContent = result.total
            ? `${numbers.format(first)}–${numbers.format(first + result.accounts.length - 1)} / ${numbers.format(result.total)} tài khoản`
            : '0 tài khoản';
        el('previous').disabled = page <= 1;
        el('next').disabled = page >= pages;
    } catch (error) {
        if (request.signal.aborted) return;
        if (error.status === 401) showLogin(error.message, true);
        else message('list-error', error.message);
    } finally {
        if (request === listRequest) el('accounts-table').setAttribute('aria-busy', 'false');
    }
}

async function showDetail(account) {
    detailRequest?.abort();
    const request = new AbortController();
    detailRequest = request;
    el('detail-title').textContent = account.name;
    const body = el('detail-body');
    body.replaceChildren(node('p', 'Đang tải thông tin…'));
    el('detail').showModal();
    try {
        const { user, groups } = await api('/accounts/' + account.id, { signal: request.signal });
        if (request.signal.aborted) return;
        const facts = node('dl', null, 'detail-grid');
        const items = [
            ['Email', user.email || 'Chưa gắn'],
            ['Số điện thoại', user.phone || 'Chưa gắn'],
            ['Vai trò', roleLabels[user.role]],
            ['Ngày đăng ký', dates.format(user.createdAt)],
            ['Google', user.google ? 'Đã liên kết' : 'Chưa liên kết'],
        ];
        for (const [label, value] of items) {
            const pair = node('div');
            pair.append(node('dt', label), node('dd', value));
            facts.append(pair);
        }
        const memberships = node('ul', null, 'detail-groups');
        for (const group of groups) memberships.append(node('li', group.name + ' · ' + roleLabels[group.role]));
        body.replaceChildren(facts, node('strong', 'Nhóm đã tham gia'),
            groups.length ? memberships : node('p', 'Chưa tham gia nhóm.'));
        const revoke = node('button', 'Thu hồi phiên đăng nhập', 'secondary revoke-button');
        const status = node('p', '', 'notice');
        status.setAttribute('role', 'status');
        revoke.type = 'button';
        revoke.addEventListener('click', async () => {
            if (!window.confirm('Đăng xuất tài khoản này khỏi các thiết bị đang đăng nhập?')) return;
            revoke.disabled = true;
            try {
                const result = await api('/accounts/' + user.id + '/revoke-sessions', { method: 'POST' });
                status.textContent = `Đã thu hồi ${result.revoked} phiên.`;
            } catch (error) {
                if (error.status === 401) showLogin(error.message, true);
                else status.textContent = error.message;
            } finally {
                revoke.disabled = false;
            }
        });
        body.append(revoke, status);
    } catch (error) {
        if (request.signal.aborted) return;
        if (error.status === 401) showLogin(error.message, true);
        else body.replaceChildren(node('p', error.message, 'error'));
    }
}

el('login').addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = event.currentTarget.querySelector('button');
    const body = Object.fromEntries(new FormData(event.currentTarget));
    button.disabled = true;
    message('login-error', '');
    try {
        const { username } = await api('/login', { method: 'POST', body });
        showDashboard(username);
    } catch (error) {
        message('login-error', error.message);
    } finally {
        el('login-password').value = '';
        button.disabled = false;
    }
});
el('logout').addEventListener('click', async () => {
    el('logout').disabled = true;
    try {
        await api('/logout', { method: 'POST' });
        showLogin(null, true);
    } catch (error) {
        if (error.status === 401) showLogin(null, true);
        else message(!el('analytics').hidden ? 'analytics-status'
            : !el('workspaces').hidden ? 'workspace-status' : 'list-error', error.message);
    } finally {
        el('logout').disabled = false;
    }
});
el('filters').addEventListener('submit', (event) => {
    event.preventDefault();
    filter = { q: el('query').value.trim(), role: el('role').value, group: el('group').value };
    load();
});
el('role').addEventListener('change', () => el('filters').requestSubmit());
el('group').addEventListener('change', () => el('filters').requestSubmit());
el('refresh').addEventListener('click', () => load(page));
for (const [view, control] of Object.entries(views)) {
    el(control).addEventListener('click', () => openView(view));
}
el('workspace-filters').addEventListener('submit', (event) => {
    event.preventDefault();
    workspaceFilter = { q: el('workspace-query').value.trim(), kind: el('workspace-kind').value };
    loadWorkspaces();
});
el('workspace-kind').addEventListener('change', () => el('workspace-filters').requestSubmit());
el('refresh-workspaces').addEventListener('click', () => loadWorkspaces(workspacePage));
el('workspace-prev').addEventListener('click', () => { if (workspacePage > 1) loadWorkspaces(workspacePage - 1); });
el('workspace-next').addEventListener('click', () => { if (workspacePage < workspacePages) loadWorkspaces(workspacePage + 1); });
el('refresh-analytics').addEventListener('click', loadAnalytics);
el('analytics-days').addEventListener('change', loadAnalytics);
el('chart-day').addEventListener('change', (event) => selectChartDay(Number(event.currentTarget.value)));
for (const button of document.querySelectorAll('.segments [data-series]')) {
    button.addEventListener('click', () => selectSeries(button.dataset.series));
}
el('previous').addEventListener('click', () => { if (page > 1) load(page - 1); });
el('next').addEventListener('click', () => { if (page < pages) load(page + 1); });
el('detail').addEventListener('close', () => {
    detailRequest?.abort();
    if (el('detail').open) return;
    el('detail-body').replaceChildren();
});
api('/session').then(({ username }) => showDashboard(username)).catch((error) => {
    showLogin(error.status === 401 ? null : error.message);
});
