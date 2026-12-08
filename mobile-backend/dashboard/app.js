const $ = (id) => document.getElementById(id);
const roles = { manager: 'Quản lý đội xe', parent: 'Bố mẹ', driver: 'Tài xế' };
const rolePaths = { manager: 'chu-doi-xe', parent: 'bo-me', driver: 'tai-xe' };
const roleIntro = {
  manager: 'Quản lý đội xe, phân công tài xế và theo dõi cảnh báo.',
  parent: 'Xem camera bàn học, nhận thông báo và phản hồi yêu cầu của con.',
  driver: 'Xem xe được giao, ghép camera cabin và theo dõi chuyến đi.',
};
const heading = { manager: 'Đội xe', parent: 'Góc học', driver: 'Chuyến đi' };
const groups = { manager: 'fleet', parent: 'family', driver: 'fleet' };
const eventNames = {
  'study.permission_phone': 'Con xin dùng điện thoại tra bài',
  'study.permission_away': 'Con xin ra ngoài',
  'study.phone_detected': 'Điện thoại xuất hiện trong vùng học',
  'study.left': 'Đã rời vùng học',
  'study.returned': 'Đã quay lại vùng học',
  'study.permission_decided': 'Bố mẹ đã phản hồi',
  'study.permission_recorded_phone': 'Góc học đã cho phép tra bài',
  'study.permission_recorded_away': 'Góc học đã cho phép ra ngoài',
  'driver.warning': 'Dấu hiệu buồn ngủ',
  'driver.stop_requested': 'Yêu cầu dừng an toàn',
  'driver.continued_after_request': 'Xe đi tiếp sau yêu cầu dừng',
  'driver.rest_started': 'Tài xế xác nhận đã đỗ',
  'driver.rest_interrupted': 'Xe chạy trong giờ nghỉ',
  'driver.trip_started': 'Bắt đầu chuyến',
  'driver.trip_ended': 'Kết thúc chuyến',
};
const time = (date) => date ? new Date(date).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) : '—';
const km = (value) => Number.isFinite(value) ? value.toLocaleString('vi-VN', { maximumFractionDigits: 2 }) + ' km' : '—';
const requestedRole = location.pathname.split('/').filter(Boolean).at(-1);
let role = Object.keys(rolePaths).find(key => rolePaths[key] === requestedRole) ?? 'manager';
let mode = 'login';
let account;
let active;
let tab;
let poll;
let epoch = 0;
let liveTimer;
let liveUrl;
let selectedVehicle = '';

function el(tag, props = {}, ...children) {
  const item = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'on') item.addEventListener('click', value);
    else if (value !== undefined && value !== false) item.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children.flat(Infinity)) if (child !== undefined && child !== null && child !== false) item.append(child);
  return item;
}
const panel = (title, ...children) => el('article', { class: 'panel' }, el('h2', {}, title), children);
const quiet = (name, on) => el('button', { type: 'button', class: 'quiet', on }, name);
const button = (name, on, disabled = false) => el('button', { type: 'button', on, disabled }, name);

async function api(path, method = 'GET', payload, binary = false) {
  const response = await fetch('/v1' + path, {
    method, credentials: 'same-origin', headers: {
      ...(account?.token ? { Authorization: 'Bearer ' + account.token } : {}),
      ...(payload === undefined ? {} : { 'Content-Type': 'application/json' }),
    }, body: payload === undefined ? undefined : JSON.stringify(payload),
  });
  if (response.status === 204) return null;
  if (response.ok && binary) return response.blob();
  const value = await response.json();
  if (!response.ok) {
    if (response.status === 401 && account && !path.startsWith('/auth')) resetSession();
    throw Error(value.error?.message || 'Chưa thực hiện được yêu cầu.');
  }
  return value;
}
const path = (suffix) => '/workspaces/' + active.id + suffix;
function saveSession() {
  sessionStorage.setItem('omnilife-web', JSON.stringify({ account, role, activeId: active?.id }));
}
function resetSession() {
  epoch++;
  clearInterval(poll);
  account = null;
  active = null;
  sessionStorage.removeItem('omnilife-web');
  $('current-account').hidden = true;
  $('workspace').hidden = true;
  $('access').hidden = false;
  $('auth').reset();
  mode = 'login';
  renderAuth();
}
function syncRolePath() {
  const url = '/dashboard/' + rolePaths[role];
  if (location.pathname !== url) history.replaceState(null, '', url);
}
function renderAuth() {
  $('roles').replaceChildren(...Object.entries(roles).map(([value, name]) =>
    el('button', { type: 'button', 'aria-pressed': String(value === role), on: () => { role = value; syncRolePath(); renderAuth(); } }, name)));
  const activation = mode === 'register' && role === 'driver';
  const title = mode === 'login' ? 'Đăng nhập' : activation ? 'Kích hoạt tài xế' : 'Tạo tài khoản';
  $('auth-title').textContent = mode === 'login' ? title + ' · ' + roles[role] : title;
  $('role-summary').textContent = roleIntro[role];
  document.title = 'OmniLife · ' + roles[role];
  $('submit').textContent = title;
  $('name-field').hidden = mode === 'login' || activation;
  $('name-field').firstElementChild.required = !$('name-field').hidden;
  $('code-field').hidden = !activation;
  $('code-field').firstElementChild.required = activation;
  $('change-mode').textContent = mode === 'register' ? 'Đã có tài khoản? Đăng nhập'
    : role === 'driver' ? 'Có mã quản lý cấp? Kích hoạt' : 'Chưa có tài khoản? Đăng ký';
  $('auth-error').textContent = '';
}
$('change-mode').onclick = () => { mode = mode === 'login' ? 'register' : 'login'; renderAuth(); };
$('auth').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const data = Object.fromEntries(new FormData(form));
  if (mode === 'login' && /^omfa_[a-zA-Z0-9_-]{32}$/.test(data.password.trim())) {
    role = 'driver';
    mode = 'register';
    renderAuth();
    form.elements.code.value = data.password.trim();
    form.elements.password.value = '';
    $('auth-error').textContent = 'Đặt mật khẩu riêng để hoàn tất kích hoạt.';
    form.elements.password.focus();
    return;
  }
  $('submit').disabled = true;
  $('auth-error').textContent = '';
  const route = mode === 'login' ? '/auth/login' : role === 'driver' ? '/auth/activate-driver' : '/auth/register';
  try {
    account = await api(route, 'POST', { ...data, role, mode: role === 'parent' ? 'family' : 'driver' });
    if (Object.hasOwn(roles, account.user.role)) role = account.user.role;
    $('auth').reset();
    await begin();
  } catch (error) {
    $('auth-error').textContent = error.message;
  } finally {
    $('submit').disabled = false;
  }
});
$('logout').onclick = async () => {
  try { await api('/auth/logout', 'POST'); } catch {}
  resetSession();
};

function tabs() {
  return role === 'manager' ? [['home','Tổng quan'],['roster','Xe và tài xế'],['cameras','Camera'],['messages','Thông báo'],['guide','Hướng dẫn']]
    : role === 'parent' ? [['home','Góc học'],['cameras','Camera gia đình'],['messages','Tin nhắn'],['guide','Hướng dẫn']]
    : [['home','Chuyến đi'],['cameras','Camera hành trình'],['messages','Thông báo'],['guide','Hướng dẫn']];
}
function sidebar() {
  $('sidebar').replaceChildren(...tabs().map(([id,label]) =>
    el('button', { type: 'button', 'aria-current': tab === id ? 'page' : undefined, on: () => void openTab(id) }, label)));
}
async function begin(preferred) {
  syncRolePath();
  document.title = 'OmniLife · ' + roles[role];
  $('access').hidden = true;
  $('workspace').hidden = false;
  $('current-account').hidden = false;
  $('user-name').textContent = account.user.name;
  $('board-role').textContent = roles[role];
  $('last-update').textContent = '';
  const options = account.workspaces.filter((item) => item.role === role);
  const saved = options.find((group) => group.id === preferred);
  if (saved || options.length === 1) {
    await enter(saved || options[0]);
    return;
  }
  $('sidebar').replaceChildren();
  $('board-name').textContent = heading[role];
  const cards = options.map((group) => button(group.name, () => void enter(group)));
  if (role !== 'driver') cards.push(formPanel(role === 'parent' ? 'Tạo gia đình' : 'Tạo đội xe',
    [['name','Tên nhóm']], 'Tạo nhóm', async (data) => {
      const group = await api('/workspaces', 'POST', { ...data, kind: groups[role] });
      account.workspaces.push(group);
      await enter(group);
    }));
  cards.push(formPanel('Tham gia nhóm bằng mã', [['code','Mã mời']], 'Tham gia', async (data) => {
    const group = await api('/invitations/accept', 'POST', data);
    account.workspaces.push(group);
    if (group.role !== role) {
      role = group.role;
      $('board-role').textContent = roles[role];
    }
    await enter(group);
  }));
  $('board-body').replaceChildren(el('div',{class:'stack'},cards));
}
async function enter(group) {
  active = group;
  const firstTab = role === 'driver' && account.assignedVehicle ? 'cameras' : 'home';
  account.assignedVehicle = null;
  $('board-name').textContent = group.name;
  $('board-role').textContent = roles[role];
  saveSession();
  const terms = await api('/terms');
  if (!terms.accepted.some((item) => item.role === role)) {
    $('sidebar').replaceChildren();
    const submit = button('Đồng ý và tiếp tục', async () => {
      try {
        await api('/terms/accept','POST',{role,version:terms.version});
        await openTab(firstTab);
      } catch(error) { report(error); }
    }, true);
    const agree = el('input',{type:'checkbox',id:'accept'});
    agree.addEventListener('change', () => { submit.disabled = !agree.checked; });
    $('board-body').replaceChildren(panel('Điều khoản sử dụng',
      el('div',{class:'stack'},...terms.sections.map((section)=>el('div',{},el('h3',{},section.title),el('p',{},section.body)))),
      el('label',{class:'spaced'},'Tôi đã đọc và đồng ý',agree),submit));
    return;
  }
  await openTab(firstTab);
}

function report(error) { $('board-status').textContent = error?.message || String(error); }
function reportOk(message = '') { $('board-status').textContent = message; }
function formPanel(title, fields, action, submit) {
  const box = el('form', { method: 'post' });
  for (const [name,label,type] of fields) {
    box.append(el('label',{},label,el(type === 'textarea' ? 'textarea' : 'input',
      { name, type: type === 'textarea' ? undefined : type ?? 'text', required:true, maxlength: type === 'textarea' ? 1000 : 128 })));
  }
  const send = el('button',{type:'submit'},action);
  const status = el('p',{class:'status','aria-live':'polite'});
  box.append(send,status);
  box.addEventListener('submit', async (event)=>{
    event.preventDefault();
    if(send.disabled) return;
    send.disabled = true;
    status.textContent = '';
    try {
      await submit(Object.fromEntries(new FormData(box)));
      box.reset();
    } catch(error) { status.textContent = error.message; }
    finally { send.disabled=false; }
  });
  return panel(title,box);
}
function codeDialog(title, code, description) {
  showDialog(title,el('p',{},description),el('p',{class:'dialog-code'},code),
    quiet('Sao chép',async()=>{try{await navigator.clipboard.writeText(code);}catch{}}));
}
function showDialog(title,...content) {
  $('dialog-title').textContent = title;
  $('dialog-body').replaceChildren(...content);
  if (!$('overlay').open) $('overlay').showModal();
}
$('close-dialog').onclick = () => $('overlay').close();
$('overlay').addEventListener('close', () => {
  clearInterval(liveTimer);
  if (liveUrl) URL.revokeObjectURL(liveUrl);
  liveUrl = undefined;
  $('dialog-body').replaceChildren();
});
function row(title, details, action) {
  return el('div',{class:'row'},el('div',{},el('b',{},title),details ? el('p',{},details) : null),action);
}
function badge(label, alert = false) {
  return el('span',{class:'badge'+(alert?' alert':'')},label);
}
function empty(message) { return el('p',{class:'muted'},message); }

async function openTab(next) {
  clearInterval(poll);
  tab = next;
  selectedVehicle = '';
  const requestEpoch = ++epoch;
  reportOk();
  sidebar();
  $('last-update').textContent = '';
  $('board-body').replaceChildren(empty('Đang tải dữ liệu…'));
  if (next === 'home' && role === 'manager') {
    $('board-body').replaceChildren(el('div',{id:'fleet-data'}));
    const refresh = async () => {
      try {
        const data = await api(path('/map'));
        if (epoch === requestEpoch) {
          renderFleet(data,$('fleet-data'));
          $('last-update').textContent = 'Cập nhật ' + time(data.serverTime);
        }
      } catch(error) { if(epoch === requestEpoch) report(error); }
    };
    await refresh();
    if (epoch === requestEpoch) poll = setInterval(refresh,5000);
    return;
  }
  try {
    const nodes = await (() => {
      if (next === 'home') return role === 'parent' ? family() : driver();
      if (next === 'roster') return roster();
      if (next === 'cameras') return cameras();
      if (next === 'messages') return messages();
      return guide();
    })();
    if (epoch !== requestEpoch) return;
    $('board-body').replaceChildren(nodes);
    if (next === 'home' || next === 'messages') {
      let refreshing = false;
      const refresh = async () => {
        if (refreshing || document.hidden || $('overlay').open || document.activeElement?.closest('form')) return;
        refreshing = true;
        try {
          const refreshed = await (next === 'messages' ? messages() : role === 'parent' ? family() : driver());
          if (epoch === requestEpoch && !document.activeElement?.closest('form')) {
            $('board-body').replaceChildren(refreshed);
            $('last-update').textContent = 'Cập nhật ' + time(Date.now());
          }
        } catch(error) { if (epoch === requestEpoch) report(error); }
        finally { refreshing = false; }
      };
      poll = setInterval(refresh, 5500);
    }
  } catch(error) { if(epoch === requestEpoch) report(error); }
}

function status(car) {
  const trip = car.trip;
  if (!car.active) return 'Chưa có chuyến';
  if (trip?.stop?.status === 'pending') return 'Chờ xác nhận dừng';
  if (trip?.stop?.status === 'resting') return 'Đang nghỉ';
  if (car.alert) return 'Có cảnh báo';
  if (!trip?.positionFresh) return 'Vị trí chưa cập nhật';
  if (trip.movement === 'moving') return 'Đang chạy';
  if (trip.movement === 'stationary') return 'Đứng yên';
  return 'Đang xác định';
}
function locationLink(point) {
  return el('a',{href:'https://www.google.com/maps/search/?api=1&query='+encodeURIComponent(point.lat+','+point.lon),
    target:'_blank',rel:'noreferrer'},'Mở vị trí trong Google Maps');
}
function vehicleDetails(car) {
  const trip=car.trip;
  const panes=[el('p',{},car.driverName || 'Chưa phân công tài xế'),el('p',{},status(car)),el('p',{},'Trong chuyến '+km(trip?.distanceKm))];
  if (trip?.position) panes.push(el('p',{},'GPS cập nhật '+time(trip.position.observedAt)),locationLink(trip.position));
  if (trip?.stop) panes.push(el('p',{},'Đi thêm sau lệnh dừng '+km(trip.stop.distanceSinceRequestKm)));
  if (car.active && !['pending','resting','rest_elapsed'].includes(trip?.stop?.status)) {
    const send = button('Yêu cầu dừng an toàn', async()=>{
      send.disabled=true;
      try {
        await api(path('/trips/'+trip.id+'/stop'),'POST',{minutes:20});
        $('overlay').close();
        await openTab('home');
      } catch(error) { report(error); send.disabled=false; }
    });
    panes.push(el('div',{class:'actions'},send));
  }
  showDialog(car.plate,...panes);
}
function renderFleet(data, target) {
  const cars=data.vehicles || [];
  const points=cars.filter((car)=>car.lastPosition);
  const metrics=el('div',{class:'metrics'},[
    ['Tổng xe',cars.length,false],['Cảnh báo',cars.filter(c=>c.alert).length,true],['Đang nghỉ',cars.filter(c=>c.trip?.stop?.status==='resting').length,false],
  ].map(([title,value,alarm])=>el('div',{class:'metric'+(alarm?' attention':'')},el('b',{},String(value)),el('span',{},title))));
  const schematic=el('div',{class:'map','aria-label':'Sơ đồ vị trí đội xe'},el('small',{},points.length?'Sơ đồ theo GPS':'Đang chờ vị trí GPS của xe'));
  if(points.length){
    const lat=points.map(c=>c.lastPosition.lat), lon=points.map(c=>c.lastPosition.lon);
    const minLat=Math.min(...lat), minLon=Math.min(...lon);
    const h=Math.max(.003,Math.max(...lat)-minLat), w=Math.max(.003,Math.max(...lon)-minLon);
    for(const car of points){
      const marker=el('button',{type:'button',class:'pin'+(car.alert?' alert':''),on:()=>vehicleDetails(car)},car.plate);
      marker.style.left=(12+76*(car.lastPosition.lon-minLon+(w-(Math.max(...lon)-minLon))/2)/w)+'%';
      marker.style.top=(14+68*(1-(car.lastPosition.lat-minLat+(h-(Math.max(...lat)-minLat))/2)/h))+'%';
      schematic.append(marker);
    }
  }
  const list=cars.length?cars.map(car=>row(car.plate,car.driverName,quiet(status(car),()=>vehicleDetails(car)))):empty('Thêm xe trong mục Xe và tài xế.');
  target.replaceChildren(metrics,el('div',{class:'dashboard-grid'},
    panel('Vị trí đội xe',schematic),
    panel('Danh sách xe',el('div',{class:'rows'},list))));
}

async function roster() {
  const [vehicles, members, registrations]=await Promise.all([api(path('/vehicles')),api(path('/members')),api(path('/driver-accounts'))]);
  const drivers=members.members.filter(m=>m.role==='driver');
  const waiting = new Map(registrations.pending.map(item => [item.vehicleId, item]));
  const handoff = (invite) => {
    const car = invite.vehicle ? 'Xe ' + invite.vehicle.plate + '. ' : '';
    codeDialog('Mã đăng nhập lần đầu', invite.code, car + 'Email: ' + invite.email +
      '. Tài xế dán mã vào ô Mật khẩu rồi đặt mật khẩu riêng. Mã dùng một lần trong 24 giờ.');
  };
  const assignments=vehicles.vehicles.map(car=>{
    const pending = waiting.get(car.id);
    if (pending) return row(car.plate, car.name + ' · Chờ ' + pending.name + ' kích hoạt',
      quiet('Cấp lại mã', async () => {
        try {
          handoff(await api(path('/driver-accounts'), 'POST', { name:pending.name, email:pending.email, vehicleId:car.id }));
        } catch (error) { report(error); }
      }));
    const select = el('select',{'aria-label':'Phân công xe '+car.plate},
      el('option',{value:''},'Chưa phân công'),drivers.map(person=>el('option',{value:person.id,selected:car.driverId===person.id},person.name)));
    select.onchange=async()=>{try {await api(path('/vehicles/'+car.id+'/driver'),'PUT',{driverId:select.value||null});reportOk('Đã cập nhật phân công.');}
      catch(error){report(error);select.value=car.driverId||'';} };
    return row(car.plate, car.name,select);
  });
  return el('div',{class:'dashboard-grid'},
    panel('Xe trong đội',el('div',{class:'rows'},assignments.length?assignments:empty('Đội xe chưa có xe.'))),
    el('div',{class:'stack'},
      formPanel('Thêm xe và cấp tài khoản',[
        ['plate','Biển số'],['vehicleName','Tên xe'],['name','Họ tên tài xế'],['email','Email tài xế','email'],
      ],'Lưu và cấp mã',async ({plate,vehicleName,name,email})=>{
        const invite=await api(path('/driver-accounts'),'POST',{name,email,vehicle:{plate,name:vehicleName}});
        await openTab('roster');
        handoff(invite);
      }),
      formPanel('Thêm xe',[['plate','Biển số'],['name','Tên xe']],'Lưu xe',async(data)=>{
        await api(path('/vehicles'),'POST',data);await openTab('roster');
      }),
      el('details', {}, el('summary', {}, 'Cấp mã khi chưa phân xe'),
        formPanel('Cấp mã tài xế',[['name','Họ và tên'],['email','Email','email']],'Tạo mã',async(data)=>{
          handoff(await api(path('/driver-accounts'),'POST',data));
        })),
      quiet('Mời tài xế đã có tài khoản',async()=>{
        try{const code=await api(path('/invitations'),'POST',{role:'driver'});codeDialog('Mã tham gia đội',code.code,'Gửi mã này cho tài xế đã đăng ký.');}
        catch(error){report(error);}
      })));
}

async function driver() {
  const [list, vehicles] = await Promise.all([api(path('/trips')),api(path('/vehicles'))]);
  const trip=list.trips.find(t=>t.endedAt==null);
  const detail = trip ? [row('Quãng đường chuyến',km(trip.distanceKm)),row('Tốc độ',trip.positionFresh && trip.position?.speedKmh != null ? String(Math.round(trip.position.speedKmh))+' km/h' : '—'),
    row('Lần nhận GPS',time(trip.position?.observedAt))] : [empty('Mở chuyến trên điện thoại để bật GPS.')];
  if(trip?.position) detail.push(locationLink(trip.position));
  return el('div',{class:'dashboard-grid'},panel('Chuyến hiện tại',detail),
    panel('Xe được phân công',vehicles.vehicles.length?vehicles.vehicles.map(v=>row(v.plate,v.name)):empty('Đang chờ quản lý phân xe.')));
}
async function family() {
  const [devices,events]=await Promise.all([api(path('/devices')),api(path('/events'))]);
  return el('div',{class:'dashboard-grid'},
    panel('Camera gia đình', deviceRows(devices.devices)),
    panel('Góc học',eventRows(events.events.slice(0,10))));
}
function deviceRows(devices) {
  return devices.length?devices.map(d=>row(d.label,d.online?'Đã nhận tín hiệu':'Chờ kết nối',
    d.paired?quiet('Xem camera',()=>void showCamera(d)):badge('Chờ ghép'))):empty('Chưa có camera trong nhóm.');
}
async function cameras() {
  const responses=await Promise.all([api(path('/devices')),role==='parent'?null:api(path('/vehicles'))]);
  const [data,garage]=responses;
  const vehicle=garage ? el('select',{name:'vehicleId',required:true},el('option',{value:''},'Chọn xe'),garage.vehicles.map(car=>el('option',{value:car.id},car.plate))) : null;
  const fields = el('form',{method:'post'},el('label',{},'Tên camera', el('input',{name:'label',required:true,maxlength:80})),
    vehicle ? el('label',{},'Xe',vehicle) : null,
    el('label',{},'Mã từ QR OmniLife',el('input',{name:'code',placeholder:'Để trống để lấy mã ghép',maxlength:110})),
    el('button',{type:'submit'},'Kết nối camera'));
  fields.onsubmit=async(event)=>{
    event.preventDefault();
    const submit=fields.querySelector('button');
    submit.disabled=true;
    try {
      const {code,...values}=Object.fromEntries(new FormData(fields));
      const payload={...values,kind:role==='parent'?'family_camera':'driver_camera'};
      if(code.trim()){
        const matched=/^(?:omnilife:\/\/camera\/)?(omq_[\w-]{20,65})$/.exec(code.trim());
        if(!matched)throw Error('Dùng mã QR từ bộ kết nối OmniLife.');
        await api(path('/devices/claim'),'POST',{...payload,code:matched[1]});
        await openTab('cameras');
      }else{
        const result=await api(path('/devices'),'POST',payload);
        await openTab('cameras');
        codeDialog('Mã ghép camera',result.code,'Mã có hiệu lực 10 phút. Nhập vào bộ kết nối OmniLife.');
      }
    }catch(error){report(error);}
    finally{submit.disabled=false;}
  };
  return el('div',{class:'dashboard-grid'},panel('Thiết bị đã thêm',deviceRows(data.devices)),
    panel('Ghép camera',fields,el('p',{class:'muted spaced'},'Với camera RTSP, chạy bộ kết nối OmniLife ở máy cùng mạng với camera.'),
      quiet('Hướng dẫn lắp camera', () => void openTab('guide'))));
}
async function showCamera(device) {
  const frame=el('div',{class:'camera-frame'},el('p',{},'Đang chờ hình từ camera.'));
  const stamp=empty('');
  showDialog(device.label,frame,stamp);
  let working=false;
  let last=0;
  const refresh=async()=>{
    if(working || !$('overlay').open) return;
    working=true;
    try{
      const blob=await api(path('/devices/'+device.id+'/live'),'GET',undefined,true);
      if(!$('overlay').open || !$('dialog-body').contains(frame)) return;
      if(blob){
        if(liveUrl)URL.revokeObjectURL(liveUrl);
        liveUrl=URL.createObjectURL(blob);
        frame.replaceChildren(el('img',{src:liveUrl,alt:'Ảnh cập nhật từ camera'}));
        last=Date.now();
      }
      stamp.textContent=last?(Date.now()-last>8000?'Ảnh gần nhất · Tín hiệu gián đoạn':'Cập nhật '+time(last)):'Đang chờ bộ kết nối gửi hình.';
    }catch(error){stamp.textContent=error.message;}
    finally{working=false;}
  };
  await refresh();
  if($('overlay').open && $('dialog-body').contains(frame))liveTimer=setInterval(refresh,1400);
}
function eventRows(events) {
  const list=events.filter(e=>e.type!=='device.camera_check');
  return list.length?list.map(event=>row(eventNames[event.type]||'Cập nhật OmniLife',time(event.observedAt),quiet('Chi tiết',()=>void showEvent(event))))
    :empty('Chưa có sự kiện.');
}
async function messages() {
  const [events,chat]=await Promise.all([api(path('/events')),role==='parent'?api(path('/chat')):null]);
  const updates=panel('Sự kiện và thông báo',eventRows(events.events));
  if(!chat) return updates;
  return el('div',{class:'dashboard-grid'},updates,
    el('div',{class:'stack'},
      panel('Nhắn cho gia đình',chat.messages.length?chat.messages.map(m=>el('div',{class:'note'},el('b',{},m.senderName||'Camera'),el('p',{},m.body),el('small',{},time(m.at)))):empty('Chưa có tin nhắn.')),
      formPanel('Tin mới',[['body','Tin nhắn','textarea']],'Gửi tin',async data=>{await api(path('/chat'),'POST',data);await openTab('messages');})));
}
async function showEvent(event) {
  const children=[el('p',{},time(event.observedAt))];
  const box=el('div');
  if(event.photoPath){
    try{
      const image=await api(event.photoPath.replace(/^\/v1/,''),'GET',undefined,true);
      liveUrl=URL.createObjectURL(image);
      box.append(el('img',{src:liveUrl,alt:'Ảnh của sự kiện'}));
    }catch(error){box.append(empty(error.message));}
  }
  children.push(box);
  if(event.permission?.status==='pending' && role==='parent'){
    children.push(el('div',{class:'actions'},[true,false].map(approved=>button(approved?'Cho phép':'Từ chối',async()=>{
      try{await api(path('/events/'+event.id+'/decision'),'POST',{approved});$('overlay').close();await openTab(tab);}
      catch(error){report(error);}
    }))));
  }
  showDialog(eventNames[event.type]||'Sự kiện',...children);
}
async function guide() {
  const [terms, setup] = await Promise.all([api('/terms'), api(path('/camera-guide'))]);
  return el('div',{class:'dashboard-grid'},
    panel(setup.title,el('ol',{class:'camera-steps'},setup.steps.map(step =>
      el('li',{},el('h3',{},step.title),el('p',{},step.body),
        step.command ? el('pre',{class:'camera-command'},el('code',{},step.command)) : null))),
      el('p',{class:'note'},setup.compatibility), quiet('Mở camera', () => void openTab('cameras'))),
    panel('Điều khoản sử dụng',el('div',{class:'stack'},terms.sections.map(s=>el('div',{},el('h3',{},s.title),el('p',{},s.body))))));
}

renderAuth();
try {
  const stored=JSON.parse(sessionStorage.getItem('omnilife-web')||'null');
  if (stored?.account?.token && roles[stored.role]) {
    account=stored.account;
    role=stored.role;
    void api('/me').then(current=>{
      account={...account,...current};
      if (Object.hasOwn(roles, current.user.role)) role = current.user.role;
      return begin(stored.activeId);
    }).catch(resetSession);
  }
}catch{resetSession();}

