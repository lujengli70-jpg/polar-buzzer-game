// ==========================================================
// 使用者手機端邏輯 (User Buzzer Frontend Logic)
// ==========================================================

(function () {
  // 解析 URL 取得組別編號 (例如 /0/user -> groupId = 0)
  const pathSegments = window.location.pathname.split('/').filter(Boolean);
  let groupId = '0';
  if (pathSegments.length > 0 && /^\d+$/.test(pathSegments[0])) {
    const parsed = parseInt(pathSegments[0], 10);
    if (parsed >= 0 && parsed <= 7) {
      groupId = String(parsed);
    }
  }

  // 設備與分頁唯一性識別碼 (防止同一手機多開分頁搶答)
  let deviceId = localStorage.getItem('buzzer_device_uuid');
  if (!deviceId) {
    deviceId = 'dev_' + Math.random().toString(36).substring(2, 10) + '_' + Date.now();
    localStorage.setItem('buzzer_device_uuid', deviceId);
  }

  let tabId = sessionStorage.getItem('buzzer_tab_uuid');
  if (!tabId) {
    tabId = 'tab_' + Math.random().toString(36).substring(2, 10) + '_' + Date.now();
    sessionStorage.setItem('buzzer_tab_uuid', tabId);
  }

  // DOM 元素快取
  const deviceLockModal = document.getElementById('deviceLockModal');
  const deviceLockMessage = document.getElementById('deviceLockMessage');
  const retryDeviceConnectBtn = document.getElementById('retryDeviceConnectBtn');

  retryDeviceConnectBtn.addEventListener('click', () => {
    sendUserJoin(true); // 強制切換接管此房間並關閉舊分頁連線
  });

  function showDeviceLockScreen(msg) {
    if (msg) deviceLockMessage.innerHTML = msg.replace(/\n/g, '<br>');
    deviceLockModal.style.display = 'flex';
    nameModal.style.display = 'none';
  }

  const groupBadge = document.getElementById('groupBadge');
  const displayName = document.getElementById('displayName');
  const statusDot = document.getElementById('statusDot');
  const roomStatusText = document.getElementById('roomStatusText');
  const statusToast = document.getElementById('statusToast');

  const buzzerBtn = document.getElementById('buzzerBtn');
  const outerSpinRing = document.getElementById('outerSpinRing');
  const outerGlowRing = document.getElementById('outerGlowRing');
  const winnerFlashRing = document.getElementById('winnerFlashRing');
  const btnIcon = document.getElementById('btnIcon');
  const btnText = document.getElementById('btnText');
  const btnSub = document.getElementById('btnSub');

  const nameModal = document.getElementById('nameModal');
  const nameInput = document.getElementById('nameInput');
  const nameCount = document.getElementById('nameCount');
  const saveNameBtn = document.getElementById('saveNameBtn');

  // 本地狀態
  let currentUserName = localStorage.getItem('buzzer_username') || '';
  let roomStatus = 'LOCKED'; // 'LOCKED' | 'OPEN' | 'FINISHED'
  let hasWonThisRound = false;

  function updateGroupBadge(name) {
    if (!groupBadge) return;
    const finalName = name || `第 ${groupId} 組`;
    groupBadge.innerText = finalName;
    try {
      localStorage.setItem(`group_name_${groupId}`, finalName);
    } catch (e) { }
  }

  const initialGroupName = localStorage.getItem(`group_name_${groupId}`);
  updateGroupBadge(initialGroupName || `第 ${groupId} 組`);

  // 1. 姓名處理
  function showNameModal() {
    nameModal.style.display = 'flex';
    nameInput.value = currentUserName;
    nameCount.innerText = currentUserName.length;
    setTimeout(() => nameInput.focus(), 150);
  }

  function hideNameModal() {
    nameModal.style.display = 'none';
  }

  nameInput.addEventListener('input', () => {
    nameCount.innerText = nameInput.value.length;
  });

  saveNameBtn.addEventListener('click', () => {
    const val = nameInput.value.trim().substring(0, 16);
    if (!val) {
      alert('請輸入有效的大名！');
      return;
    }
    currentUserName = val;
    localStorage.setItem('buzzer_username', currentUserName);
    displayName.innerText = currentUserName;
    hideNameModal();

    if (socket && socket.connected) {
      socket.emit('set_name', { name: currentUserName });
    }
  });

  displayName.addEventListener('click', () => {
    showNameModal();
  });

  // 如果第一次進入沒有大名，彈窗詢問
  if (!currentUserName) {
    showNameModal();
  } else {
    displayName.innerText = currentUserName;
  }

  // 2. Socket.IO 連線
  const socket = io();

  function sendUserJoin(force = false) {
    socket.emit('join_room', {
      groupId: groupId,
      role: 'user',
      name: currentUserName || '闖關者',
      deviceId: deviceId,
      tabId: tabId,
      forceTakeover: force
    }, (response) => {
      if (response && response.success === false && response.reason === 'DEVICE_ALREADY_CONNECTED') {
        showDeviceLockScreen(response.message);
      } else if (response && response.success) {
        deviceLockModal.style.display = 'none';
        if (response.state) {
          updateUIState(response.state);
        }
      }
    });
  }

  socket.on('connect', () => {
    console.log('[Socket] 已連線至伺服器 ID:', socket.id);
    sendUserJoin(false);
  });

  // 使用者離開頁面 (按上一頁或切換) 立即主動斷線釋放設備佔用
  window.addEventListener('pagehide', () => {
    if (socket && socket.connected) {
      socket.disconnect();
    }
  });
  window.addEventListener('beforeunload', () => {
    if (socket && socket.connected) {
      socket.disconnect();
    }
  });

  // 監聽設備鎖定事件 (已被其他分頁占用)
  socket.on('device_locked', (data) => {
    showDeviceLockScreen(data.message);
  });

  // 接收房間完整狀態 (初次加入或重整時)
  socket.on('room_state', (data) => {
    roomStatus = data.status;
    if (data.groupName) {
      updateGroupBadge(data.groupName);
    }
    updateUIState(data);
  });

  // 監聽關主自訂組別名稱即時變更
  socket.on('group_name_updated', (data) => {
    if (data.groupName) {
      updateGroupBadge(data.groupName);
    }
  });

  // 關主開通搶答
  socket.on('buzzer_opened', (data) => {
    roomStatus = 'OPEN';
    hasWonThisRound = false;
    clientSpamCount = 0;
    clientTapTime = 0;
    updateStatusVisuals('OPEN');
    if (!isFrozen) {
      showToast('⚡ 關主已開通！請立刻搶答！', 'toast-ready');
    }
  });

  // 關主重置回合
  socket.on('buzzer_reset', () => {
    roomStatus = 'LOCKED';
    hasWonThisRound = false;
    clientSpamCount = 0;
    clientTapTime = 0;

    // 清除結冰冷凍狀態
    if (freezeTimer) {
      clearInterval(freezeTimer);
      freezeTimer = null;
    }
    isFrozen = false;
    buzzerBtn.classList.remove('btn-frozen');

    // 恢復旋轉外環，關閉閃爍外環
    outerSpinRing.style.display = 'block';
    outerGlowRing.style.display = 'block';
    winnerFlashRing.style.display = 'none';

    // 恢復按鈕文字與造型
    buzzerBtn.classList.remove('btn-won', 'shake-fail');
    btnIcon.innerText = '❄️';
    btnText.innerText = '搶答';
    btnSub.innerText = 'PRESS';

    updateStatusVisuals('LOCKED');
    showToast('❄️ 關主解說中，請聽從指示準備搶答', 'toast-normal');
  });

  // 本人搶答成功 (中獎)
  socket.on('you_won', (data) => {
    hasWonThisRound = true;

    // 核心要求：外環沒有很酷的外環旋繞了，而是外環呈現很炫的一閃一閃(銀白~黃)750毫秒交替閃爍！
    outerSpinRing.style.display = 'none';
    outerGlowRing.style.display = 'none';
    winnerFlashRing.style.display = 'block';

    buzzerBtn.classList.add('btn-won');
    btnIcon.innerText = '🏆';
    btnText.innerText = '搶中！';
    btnSub.innerText = `第 ${data.rank} 名`;

    showToast(`🎉 恭喜！您是第 ${data.rank} 位搶答成功！`, 'toast-win');

    if ('vibrate' in navigator) {
      try {
        navigator.vibrate([200, 100, 300]);
      } catch (e) { }
    }
  });

  // 搶答名額已滿結束
  socket.on('buzzer_finished', (data) => {
    roomStatus = 'FINISHED';
    updateStatusVisuals('FINISHED');
    if (!hasWonThisRound) {
      showToast('⌛ 本回合搶答名額已滿！', 'toast-normal');
    }
  });

  // 結冰冷凍懲罰計時控制
  let isFrozen = false;
  let freezeTimer = null;
  let freezeEndTimestamp = 0;

  // 狂點連續計數 (未開放期間每下間隔在 250ms 內，連續 3 下才觸發冰凍)
  let clientTapTime = 0;
  let clientSpamCount = 0;
  const SPAM_INTERVAL_MS = 250;
  const REQUIRED_SPAM_COUNT = 3;

  function triggerFreezeLockout(durationMs = 2000) {
    if (hasWonThisRound) return;

    isFrozen = true;
    freezeEndTimestamp = Date.now() + durationMs;

    buzzerBtn.classList.remove('shake-fail');
    void buzzerBtn.offsetWidth;
    buzzerBtn.classList.add('shake-fail', 'btn-frozen');

    btnIcon.innerText = '🧊';
    btnText.innerText = '結冰冷凍';
    btnSub.innerText = `${(durationMs / 1000).toFixed(1)}s`;

    showToast('⚠️ 偵測到連續狂點！按鈕結冰冷凍 2 秒！', 'toast-frozen');

    if ('vibrate' in navigator) {
      try {
        navigator.vibrate([120, 60, 120]);
      } catch (e) { }
    }

    if (freezeTimer) {
      clearInterval(freezeTimer);
    }

    freezeTimer = setInterval(() => {
      const remainingMs = freezeEndTimestamp - Date.now();
      if (remainingMs <= 0) {
        clearInterval(freezeTimer);
        freezeTimer = null;
        isFrozen = false;
        buzzerBtn.classList.remove('btn-frozen');

        if (!hasWonThisRound) {
          btnIcon.innerText = '❄️';
          btnText.innerText = '搶答';
          btnSub.innerText = 'PRESS';

          if (roomStatus === 'OPEN') {
            showToast('⚡ 解凍完畢！通道開放中，請立刻搶答！', 'toast-ready');
          } else if (roomStatus === 'FINISHED') {
            showToast('⌛ 本回合已結束', 'toast-normal');
          } else {
            showToast('❄️ 關主解說中，請聽從指示準備搶答', 'toast-normal');
          }
        }
      } else {
        btnSub.innerText = `${(remainingMs / 1000).toFixed(1)}s`;
      }
    }, 100);
  }

  // 偷跑抖動反饋 (未達連續狂點3下時，外環維持旋轉，不結冰)
  function triggerEarlyBuzzShake() {
    buzzerBtn.classList.remove('shake-fail');
    void buzzerBtn.offsetWidth;
    buzzerBtn.classList.add('shake-fail');

    showToast('⚠️ 關主解說中，尚未開放搶答！', 'toast-warn');

    if ('vibrate' in navigator) {
      try {
        navigator.vibrate(80);
      } catch (e) { }
    }
  }

  // 偷跑或錯誤提示
  socket.on('buzz_error', (data) => {
    if (data.reason === 'EARLY_BUZZ_FROZEN') {
      triggerFreezeLockout(data.durationMs || 1500);
    } else if (data.reason === 'FROZEN') {
      triggerFreezeLockout(data.remainingMs || 1000);
    } else if (data.reason === 'LOCKED') {
      triggerEarlyBuzzShake();
    } else {
      showToast(data.message || '點擊無效', 'toast-warn');
    }
  });

  // 3. 搶答按鈕點擊處理
  buzzerBtn.addEventListener('click', handleBuzzClick);
  buzzerBtn.addEventListener('touchstart', (e) => {
    // 提升手機端響應靈敏度
    e.preventDefault();
    handleBuzzClick();
  }, { passive: false });

  function handleBuzzClick() {
    if (hasWonThisRound) {
      return;
    }

    // 若正處於結冰冷凍懲罰中，連點完全無效，給予冰霜抖動警示
    if (isFrozen) {
      buzzerBtn.classList.remove('shake-fail');
      void buzzerBtn.offsetWidth;
      buzzerBtn.classList.add('shake-fail');
      return;
    }

    const now = Date.now();

    // 偷跑判斷 (關主尚未開通)
    if (roomStatus !== 'OPEN') {
      // 狂點判定：每次間隔在 250ms 內累加，滿 3 次才觸發冰凍
      if (clientTapTime && (now - clientTapTime <= SPAM_INTERVAL_MS)) {
        clientSpamCount++;
      } else {
        clientSpamCount = 1;
      }
      clientTapTime = now;

      if (clientSpamCount >= REQUIRED_SPAM_COUNT) {
        // 連續狂點 3 下 (間隔均 <= 250ms) -> 觸發 2 秒結冰冷凍！
        clientSpamCount = 0;
        clientTapTime = 0;
        triggerFreezeLockout(2000);
        socket.emit('buzz', { timestamp: now });
      } else {
        // 點 1 下或點 2 下 (未達 3 下) -> 不冰凍！維持酷炫旋轉與微震動提示
        triggerEarlyBuzzShake();
        socket.emit('buzz', { timestamp: now });
      }
      return;
    }

    // 正常搶答中，發送搶答信號
    clientSpamCount = 0;
    clientTapTime = 0;
    socket.emit('buzz', { timestamp: now });
  }

  function updateStatusVisuals(status) {
    statusDot.className = 'status-indicator ' + status.toLowerCase();
    if (status === 'LOCKED') {
      roomStatusText.innerText = '解說待命中';
      roomStatusText.style.color = '#ff8a80';
    } else if (status === 'OPEN') {
      roomStatusText.innerText = '搶答進行中';
      roomStatusText.style.color = '#69f0ae';
    } else if (status === 'FINISHED') {
      roomStatusText.innerText = '已公佈結果';
      roomStatusText.style.color = '#ffff8d';
    }
  }

  function showToast(text, className) {
    statusToast.className = 'status-toast ' + className;
    statusToast.innerText = text;
  }

  function updateUIState(data) {
    if (data && data.groupName) {
      updateGroupBadge(data.groupName);
    }
    updateStatusVisuals(data.status);
    const myId = socket.id;
    const isWinner = data.winners && data.winners.find(w => w.id === myId);

    if (isWinner) {
      hasWonThisRound = true;
      outerSpinRing.style.display = 'none';
      outerGlowRing.style.display = 'none';
      winnerFlashRing.style.display = 'block';

      buzzerBtn.classList.add('btn-won');
      btnIcon.innerText = '🏆';
      btnText.innerText = '搶中！';
      btnSub.innerText = `第 ${isWinner.rank} 名`;
      showToast(`🎉 恭喜！您搶得第 ${isWinner.rank} 名！`, 'toast-win');
    } else if (data.status === 'OPEN') {
      showToast('⚡ 關主已開通！請立刻搶答！', 'toast-ready');
    } else if (data.status === 'FINISHED') {
      showToast('⌛ 本回合已結束', 'toast-normal');
    } else {
      showToast('❄️ 關主解說中，請聽從指示準備搶答', 'toast-normal');
    }
  }

})();
