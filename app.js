const app = document.querySelector('main')
const lang = document.querySelector('#lang')
const notice = document.querySelector('#message')
const footer = document.querySelector('footer')
const invite = location.hash.slice(1)
window.addEventListener("hashchange", () => location.reload())
let ko = (localStorage.language || navigator.language).startsWith('ko')
const slot = id => 'wd:' + id
function prune(removeKey) {
  for (const name of Object.keys(localStorage).filter(k=>k.startsWith('wd:'))) {
    const record = JSON.parse(localStorage.getItem(name))
    if (record && (record.until <= Date.now() || (removeKey && record.key === removeKey))) localStorage.removeItem(name)
  }
}
prune()
let key = invite ? JSON.parse(localStorage.getItem(slot(invite)))?.key : sessionStorage.pickup
const reopened = invite && key
if (reopened) history.replaceState(null,'','/')
let room, busy, lost, ended, oldInvite, request, checked, parkedUntil, expires
oldInvite = invite && !/^[\w-]{32}$/.test(invite)
let wakeLock, acquiring
async function keepAwake() {
  if (!navigator.wakeLock || acquiring || wakeLock || document.hidden || !key) return
  acquiring = true
  try {
    wakeLock = await navigator.wakeLock.request('screen')
    wakeLock.addEventListener('release',()=>{wakeLock = null})
    if (!key || document.hidden) await wakeLock.release()
  } catch {
    // Screen wake locks are optional, e.g. in battery saver mode.
  } finally {
    acquiring = false
  }
}
const t = (en, kr) => ko ? kr : en
const doors = () => ({main:t('Main','정문'), east:t('East','동문'), west:t('West','서문'), A:'A', B:'B', C:'C'})
const door = id => doors()[id] || t('Not chosen','선택 전')
const role = inside => inside ? t('Waiting inside','실내에서 기다리는 분') : t('Picking up','데리러 오는 분')
const button = (id, label, css='') => '<button id="'+id+'" class="'+css+'">'+label+'</button>'
const scene = '<img class="scene" width="540" height="472" alt="" src="/ui/lobby.svg">'
const link = () => location.origin + '/#' + room.invite
const time = () => performance.now()

function render() {
  const focus = document.activeElement.id
  document.documentElement.lang = ko ? 'ko' : 'en'
  lang.lang = ko ? 'en' : 'ko'
  lang.textContent = t('한국어','English')
  footer.innerHTML = '<span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg>'+
    t('No sign-in or GPS tracking','로그인과 위치 추적 없이 사용해요')+'</span><span>'+
    t('Pickup closes after 30 minutes','만남은 30분 뒤 종료돼요')+'</span>'
  app.className = ''
  let title, body, actions
  if (ended || oldInvite) {
    title = oldInvite ? t('Link unavailable','링크를 열 수 없어요') : t('Pickup closed','만남을 마쳤어요')
    body = oldInvite ? t('This link was used or expired. Ask for a new pickup.','이미 사용했거나 만료된 링크예요. 새 만남을 만들어 주세요.') :
      t('This session is no longer available.','이 만남의 정보는 더 이상 남아 있지 않아요.')
    actions = button('home',t('Back to start','처음으로'),'primary')
  } else if (lost || key && !room) {
    title = lost ? t('No current update','지금은 확인할 수 없어요') : t('Checking pickup…','만남을 확인하고 있어요')
    body = t('Please check with each other by phone if needed.','필요하면 전화로 서로 확인해 주세요.')
    actions = button('retry',t('Check again','다시 확인'),'primary')
  } else if (room) {
    app.className = 'session'
    app.innerHTML = session()
    clock()
  } else if (invite) {
    title = t('Meet at the same door','같은 문에서 만나요')
    body = t('Join only if you know who sent this link. If driving, park before using your phone.','아는 분이 보낸 링크인지 확인해 주세요. 운전 중에는 주차한 뒤 사용해 주세요.')
    actions = button('join',t('Join pickup','만남에 참여하기'),'primary')
  } else {
    title = t('Wait inside.<br>Meet at the door.','실내에서 쉬다가<br>차가 오면 만나요')
    body = t('Share a pickup with someone you trust. Check the entrance together and take your time after treatment.','치료가 끝나면 함께 갈 분과 병원 출입구를 맞춰 보세요. 차가 도착해도 더 쉴 수 있어요.')
    actions = button('inside',t('I’m waiting inside','실내에서 기다려요'),'primary') +
      button('driver',t('I’m picking someone up','데리러 갈게요'))
  }
  if (title) app.innerHTML = '<section><h1>'+title+'</h1><p class="lead">'+body+'</p><div class="stack">'+actions+'</div></section>'+scene
  if (focus) document.getElementById(focus)?.focus({preventScroll:true})
}

function session() {
  const inside = room.role === 'inside'
  const mine = room.doors[room.role]
  const other = room.doors[inside ? 'driver' : 'inside']
  const same = mine && mine === other
  const parked = parkedUntil > time()
  let title, body, controls = ''
  if (room.invite) {
    title = t('Invite your person','함께 갈 분을 초대하세요')
    body = inside ? t('Send this one-use link to the person picking you up.','데리러 오는 분에게 일회용 링크를 보내 주세요.') :
      t('Send this one-use link to the person staying inside.','실내에서 기다리는 분에게 일회용 링크를 보내 주세요.')
    if (reopened) body = t('You created this link. ','직접 만든 초대 링크예요. ') + body
    controls = '<div class="row">'+ button('copy',t('Copy link','링크 복사'),'primary')+
      (navigator.share ? button('share',t('Share','공유하기')) : '') + '</div><input hidden readonly id="url" aria-label="'+t('Invite link','초대 링크')+'">'
  } else if (!mine || !other) {
    title = !mine ? t('Which entrance?','어느 문에서 만날까요?') : t('Waiting for their choice','상대방이 고르고 있어요')
    body = t('Choose the same entrance on both phones.','두 분이 각자 같은 출입구를 골라 주세요.')
  } else if (!same) {
    title = t('Different entrances','서로 다른 문을 골랐어요')
    body = t('Check the signs together. Arrival is on hold.','출입구 이름을 다시 확인해 주세요. 도착 표시는 보류했어요.')
  } else if (room.expired) {
    title = t('Parking update expired','정차 확인 시간이 지났어요')
    body = inside ? t('Wait inside for a new parking update.','다시 정차 소식이 올 때까지 실내에서 기다려 주세요.') :
      t('Confirm again only if still parked here.','아직 이곳에 정차 중이면 다시 알려 주세요.')
    if (inside && room.acknowledged) body += t(' Earlier reply: “Take your time. I’ll wait.”',' 앞선 답장 “천천히 쉬어요. 기다릴게요.”')
    else if (inside && room.ready !== null) body += room.ready ? t(' Your ready message is saved.',' 준비됐다는 소식은 남아 있어요.') : t(' Your request for more time is saved.',' 더 쉬겠다는 요청은 남아 있어요.')
    if (!inside) {
      controls = button('move',t('I’m leaving this entrance','이곳을 떠날게요'))
      controls += button('park',t('I’m still parked here','아직 여기에 정차 중이에요'),'primary')
    }
  } else if (!parked) {
    title = inside ? t('Take your time inside','실내에서 편히 쉬세요') : t('Same entrance','같은 문을 골랐어요')
    body = inside ? t('Waiting for the driver to confirm they have parked.','아직 정차 연락이 없어요. 차가 도착하면 이 화면에 표시돼요.') :
      t('Confirm only when parked at this entrance.','이 출입구에 차를 세운 뒤에만 눌러 주세요.')
    if (!inside) controls = button('park',t('I’m parked here','여기에 차를 세웠어요'),'primary')
  } else if (!inside) {
    title = t('Arrival shared','정차 소식을 보냈어요')
    body = t('Give them time to reply. Clear this before moving.','답을 기다려 주세요. 이동하기 전에 정차 표시를 지워 주세요.')
    controls = button('move',t('Clear arrival before moving','이동 전 정차 표시 지우기'),'primary')
  } else if (room.acknowledged) {
    title = t('“Take your time. I’ll wait.”','“천천히 쉬어요. 기다릴게요.”')
    body = t('Your driver replied. Let them know when you’re ready.','보호자가 답했어요. 준비되면 알려 주세요.')
  } else if (room.ready === false) {
    title = t('Rest a little longer','조금 더 쉬세요')
    body = t('You’ve asked for more time.','조금 더 쉬겠다고 알렸어요.')
  } else if (room.ready) {
    title = t('You’ve said you’re ready','준비됐다고 알렸어요')
    body = t('Plans changed? Update the other person here.','상황이 바뀌면 여기서 다시 알려 주세요.')
  } else {
    title = t('Your driver says they’re parked','차를 세웠다고 해요')
    body = t('You decide when you’re ready. You can keep resting.','서두르지 않아도 돼요. 준비되면 알려 주세요.')
  }
  if (parked && inside) {
    if (room.ready !== false) controls += button('rest',t('I need more time','조금 더 쉴게요'),'primary')
    if (!room.ready) controls += button('ready',t('I’m ready','준비됐어요'))
  }
  if (!inside && room.ready !== null) {
    const reply = room.ready ? t('They’re ready','나갈 준비가 됐대요') :
      room.acknowledged ? t('You said you’ll wait','기다리겠다고 알렸어요') : t('Please wait a bit','조금 더 기다려 주세요')
    controls += '<strong role="status">'+reply+'</strong>'
    if (parked && !room.ready && !room.acknowledged) {
      controls += '<p>'+t('Reply only if still parked. This restarts the two-minute timer.','아직 정차 중일 때만 답해 주세요. 답장한 시점부터 2분간 정차가 표시돼요.')+'</p>'
      controls += button('ack',t('Take your time. I’ll wait.','천천히 쉬어요. 기다릴게요.'))
    }
  }
  if (!inside && !room.invite) controls += '<p id="seen"></p>'
  const place = '<fieldset><legend>'+t('Your entrance','내가 만날 출입구')+'</legend><div class="doors">'+
    Object.entries(doors()).map(([id,name])=>'<button id="door-'+id+'" aria-pressed="'+(mine===id)+'">'+name+'</button>').join('')+'</div></fieldset>'
  const pair = '<div class="pair"><span>'+t('You','나')+'<strong>'+door(mine)+'</strong></span><b aria-hidden="true">'+(same?'✓':other && mine?'≠':'···')+'</b><span>'+role(!inside)+'<strong>'+door(other)+'</strong></span></div>'
  return '<div class="summary"><div class="role">'+role(inside)+'</div><div role="status"><h1>'+title+'</h1><p>'+body+'</p></div>'+
    (parked?'<div id="clock"></div>':'')+scene+'</div><div class="panel">'+
    (room.invite?controls+place:pair+controls+place)+
    '<p>'+(inside?t('Keep this screen open for updates. Confirm directly if unsure.','이 화면을 열어 두세요. 확실하지 않으면 직접 연락해 주세요.'):
     t('Use only while parked. This app cannot detect movement.','주차한 뒤에만 사용하세요. 차량 이동은 자동 감지하지 않아요.'))+'</p>'+
    button('end',t('End pickup for both','두 사람의 만남 종료'),'text')+'</div>'
}

function clock(){
  const seen = document.querySelector('#seen')
  if (seen && room) {
    const age = room.inside_age + Math.floor((time()-checked)/1000)
    const label = t('Indoor device last connected ','실내 기기 마지막 연결 ')+age+t('s ago','초 전')
    const text = age >= 8 ? label + t('. Check by phone.','. 전화로 확인하세요.') : label
    if (seen.textContent !== text) seen.textContent = text
  }
  const el = document.querySelector('#clock')
  if (!el || !room) return
  if (room.role === 'inside') {
    if (!el.textContent) el.textContent = t('The parking update lasts two minutes. You can rest longer.','정차 표시는 2분 뒤 사라져요. 더 쉬어도 괜찮아요.')
    return
  }
  const sec = Math.ceil((parkedUntil-time())/1000)
  el.textContent = t('Parking report expires in ','정차 표시 남은 시간 ')+Math.floor(sec/60)+':'+String(sec%60).padStart(2,'0')
}
function finish(wasInvite=false){
  oldInvite = wasInvite
  ended = !oldInvite
  if (key === sessionStorage.pickup) sessionStorage.removeItem('pickup')
  prune(key)
  if (wasInvite) localStorage.removeItem(slot(invite))
  wakeLock?.release()
  room = key = null
  notice.textContent = ''
  render()
}
function expireParking(){
  room.valid_ms = 0
  room.expired = true
  render()
  send('read')
}
function hideState(){
  room = null
  lost = true
  notice.textContent = ''
  render()
}

async function send(action, extra={}) {
  if (busy || (request && action === 'read')) return
  request?.abort()
  const ctrl = request = new AbortController()
  const start = time()
  const timer = setTimeout(()=>ctrl.abort(),4500)
  busy = action !== 'read'
  if (busy) notice.textContent = ''
  try {
    const response = await fetch('/pickup',{method:'POST',signal:ctrl.signal,
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({action,key:key||'',version:room?.version,...extra})})
    if (request !== ctrl) return
    if (response.status === 410) return finish(action==='join')
    if (action === 'create' && (response.status === 429 || response.status === 503)) {
      notice.textContent = response.status === 429 ?
        t('Too many pickups on this network. Close unused pickups or try later.','이 네트워크에서 만든 만남이 많아요. 쓰지 않는 만남을 종료하거나 잠시 뒤 다시 시도해 주세요.') :
        t('All pickup slots are in use. Try again later.','지금은 만남을 더 만들 수 없어요. 잠시 뒤 다시 시도해 주세요.')
      return
    }
    if (response.status === 409) {
      room = null
      render()
      notice.textContent = t('Pickup changed. Checking again.','만남 정보가 바뀌어 다시 확인해요.')
      setTimeout(()=>send('read'),0)
      return
    }
    if (!response.ok) throw Error()
    const data = await response.json()
    if (request !== ctrl) return
    if (data.ended) return finish()
    const changed = !room || room.version !== data.version || room.expired !== data.expired
    key = sessionStorage.pickup = data.key
    if (action === 'join' || action === 'create') {
      localStorage.setItem(slot(data.invite || invite),JSON.stringify({key,until:Date.now()+data.session_ms}))
      if (action === 'join') history.replaceState(null,'','/')
    }
    checked = start
    expires = start + data.session_ms
    parkedUntil = start + data.valid_ms
    if (document.hidden || !navigator.onLine || time()-start>8000 || time()>=expires) return hideState()
    room = data
    lost = false
    if (data.valid_ms>0 && time()>=parkedUntil) return expireParking()
    if (changed) {
      if (action !== 'door' || !room.invite) notice.textContent = ''
      render()
      keepAwake()
    }
  } catch {
    if (request !== ctrl) return
    if (key) hideState()
    notice.textContent = t('Could not verify the update. Please reconnect and check again.','전달 여부를 확인하지 못했어요. 연결 후 다시 확인해 주세요.')
  } finally {
    clearTimeout(timer)
    if (request === ctrl) {busy = false; request = null}
  }
}

app.addEventListener('click',async event=>{
  const id = event.target.closest('button')?.id
  if (!id || (busy && id !== 'copy' && id !== 'share')) return
  if (id === 'home') return location.replace('/')
  if (id === 'join') {
    const saved = JSON.parse(localStorage.getItem(slot(invite)))
    if (saved?.key) return location.reload()
    const claim = saved?.claim || crypto.randomUUID().replaceAll('-','')
    localStorage.setItem(slot(invite),JSON.stringify({claim,until:Date.now()+1800000}))
    return send('join',{key:invite,claim})
  }
  if (id === 'inside' || id === 'driver') return send('create',{role:id})
  if (id === 'retry') return send('read')
  if (!room) return
  if (id === 'share' || id === 'copy') {
    try {
      if (id === 'share') await navigator.share({title:'Warm Door',url:link()})
      else {
        await navigator.clipboard.writeText(link())
        notice.textContent = t('Link copied. Send it to one person.','링크를 복사했어요. 한 분에게만 보내 주세요.')
      }
    } catch (err) {
      if (err.name==='AbortError' || !room?.invite) return
      const field = document.querySelector('#url')
      field.hidden = false
      field.value = link()
      field.select()
      notice.textContent = t('Copy the selected link.','선택한 링크를 복사해 주세요.')
    }
    return
  }
  if (id === 'end' && !confirm(t('End this pickup for both people?','두 사람의 만남을 종료할까요?'))) return
  if (id.startsWith('door-')) return send('door',{door:id.slice(5)})
  send(id)
})
lang.onclick = ()=>{
  ko = !ko
  localStorage.language = ko ? 'ko':'en'
  notice.textContent = ''
  render()
}
setInterval(()=>{ if (key && !document.hidden && !busy) send('read') },2000)
setInterval(()=>{
  if (!room) return
  if (time()-checked>=8000 || time()>=expires) hideState()
  else if (room.valid_ms && time()>=parkedUntil) expireParking()
  else clock()
},250)
window.addEventListener('offline',()=>{if(key) hideState()})
document.addEventListener('visibilitychange',()=>{
  if (!key) return
  if (document.hidden) hideState()
  else send('read')
})
render()
if (key) send('read')
