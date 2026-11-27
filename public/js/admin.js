// ==========================================================
// 關主後台管理端邏輯 (Admin Console Logic)
// ==========================================================

(function () {
  // 解析 URL 取得組別編號 (例如 /0/admin -> groupId = 0)
  const pathSegments = window.location.pathname.split('/').filter(Boolean);
  let groupId = '0';
  if (pathSegments.length > 0 && /^\d+$/.test(pathSegments[0])) {
    const parsed = parseInt(pathSegments[0], 10);
    if (parsed >= 0 && parsed <= 7) {
      groupId = String(parsed);
    }
  }

  // 設備與分頁唯一性識別碼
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
  const adminDeviceLockModal = document.getElementById('adminDeviceLockModal');
  const adminDeviceLockMessage = document.getElementById('adminDeviceLockMessage');
  const retryAdminDeviceConnectBtn = document.getElementById('retryAdminDeviceConnectBtn');

  retryAdminDeviceConnectBtn.addEventListener('click', () => {
    const pwd = (adminPasswordInput && adminPasswordInput.value.trim()) || savedPassword;
    if (pwd) {
      attemptLogin(pwd, true); // 強制切換接管此房間控制台
    } else {
      window.location.reload();
    }
  });

  function showAdminDeviceLock(msg) {
    if (msg) adminDeviceLockMessage.innerHTML = msg.replace(/\n/g, '<br>');
    adminDeviceLockModal.style.display = 'flex';
    loginModal.style.display = 'none';
  }

  const loginModal = document.getElementById('loginModal');
  const adminPasswordInput = document.getElementById('adminPasswordInput');
  const adminLoginBtn = document.getElementById('adminLoginBtn');
  const loginErrorMsg = document.getElementById('loginErrorMsg');

  const adminMainPanel = document.getElementById('adminMainPanel');
  const adminGroupBadge = document.getElementById('adminGroupBadge');
  const groupNameInput = document.getElementById('groupNameInput');
  const saveGroupNameBtn = document.getElementById('saveGroupNameBtn');

  const adminStateBanner = document.getElementById('adminStateBanner');
  const adminStatusDot = document.getElementById('adminStatusDot');
  const adminStatusText = document.getElementById('adminStatusText');
  const adminSubStatusText = document.getElementById('adminSubStatusText');

  const maxWinnersSelect = document.getElementById('maxWinnersSelect');
  const openBuzzerBtn = document.getElementById('openBuzzerBtn');

  const winnersCountBadge = document.getElementById('winnersCountBadge');
  const winnerList = document.getElementById('winnerList');
  const emptyWinnerHint = document.getElementById('emptyWinnerHint');

  const onlineCount = document.getElementById('onlineCount');
  const contestantsChips = document.getElementById('contestantsChips');

  // 初始化組別資訊
  const cachedAdminGroupName = localStorage.getItem(`group_name_${groupId}`);
  if (cachedAdminGroupName) {
    updateGroupNameDisplay(cachedAdminGroupName);
  } else if (adminGroupBadge) {
    adminGroupBadge.innerText = `第 ${groupId} 組`;
  }

  function updateGroupNameDisplay(name) {
    const finalName = name || `第 ${groupId} 組`;
    if (adminGroupBadge) {
      adminGroupBadge.innerText = finalName;
    }
    if (groupNameInput) {
      groupNameInput.value = (finalName === `第 ${groupId} 組`) ? '' : finalName;
    }
    try {
      localStorage.setItem(`group_name_${groupId}`, finalName);
    } catch (e) { }
  }

  function handleSaveGroupName() {
    if (!groupNameInput) return;
    const raw = groupNameInput.value.trim().substring(0, 10);
    const nameToSend = raw || `第 ${groupId} 組`;
    socket.emit('admin_set_group_name', { groupName: nameToSend }, (res) => {
      if (res && res.success) {
        updateGroupNameDisplay(res.groupName);
        if (groupNameInput) {
          groupNameInput.style.borderColor = '#00e676';
          setTimeout(() => { groupNameInput.style.borderColor = ''; }, 1200);
        }
        if (saveGroupNameBtn) {
          const orig = saveGroupNameBtn.innerText;
          saveGroupNameBtn.innerText = '✅ 已保存';
          setTimeout(() => { saveGroupNameBtn.innerText = orig; }, 1200);
        }
      }
    });
  }

  if (saveGroupNameBtn) {
    saveGroupNameBtn.addEventListener('click', handleSaveGroupName);
  }
  if (groupNameInput) {
    groupNameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') handleSaveGroupName();
    });
  }

  // 1. 關主登入邏輯
  let savedPassword = sessionStorage.getItem(`admin_pwd_${groupId}`) || '';

  const socket = io();

  function attemptLogin(pwd, force = false) {
    loginErrorMsg.style.display = 'none';
    socket.emit('join_room', {
      groupId: groupId,
      role: 'admin',
      password: pwd,
      deviceId: deviceId,
      tabId: tabId,
      forceTakeover: force
    }, (response) => {
      if (response && response.success) {
        sessionStorage.setItem(`admin_pwd_${groupId}`, pwd);
        adminDeviceLockModal.style.display = 'none';
        loginModal.style.display = 'none';
        adminMainPanel.style.display = 'flex';
        renderRoomState(response.state);
      } else if (response && response.reason === 'DEVICE_ALREADY_CONNECTED') {
        showAdminDeviceLock(response.message);
      } else {
        loginErrorMsg.style.display = 'block';
        sessionStorage.removeItem(`admin_pwd_${groupId}`);
      }
    });
  }

  adminLoginBtn.addEventListener('click', () => {
    const pwd = adminPasswordInput.value.trim();
    if (!pwd) {
      loginErrorMsg.style.display = 'block';
      return;
    }
    attemptLogin(pwd, false);
  });

  adminPasswordInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      adminLoginBtn.click();
    }
  });

  // 斷線重連或自動認證
  socket.on('connect', () => {
    if (savedPassword) {
      attemptLogin(savedPassword, false);
    }
  });

  socket.on('device_locked', (data) => {
    showAdminDeviceLock(data.message);
  });

  // 離開頁面立即釋放連線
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

  let currentRoomStatus = 'LOCKED';

  // 60 秒無人搶答倒數計時管理
  let openCountdownTimer = null;
  let openExpireTimestamp = 0;

  function startOpenCountdown(openedAt) {
    stopOpenCountdown();
    const startTime = openedAt || Date.now();
    openExpireTimestamp = startTime + 60000;

    function tick() {
      const remainingSec = Math.max(0, Math.ceil((openExpireTimestamp - Date.now()) / 1000));
      if (adminSubStatusText && currentRoomStatus === 'OPEN') {
        adminSubStatusText.innerText = `${remainingSec} 秒後自動恢復`;
      }
      if (remainingSec <= 0) {
        stopOpenCountdown();
      }
    }

    tick();
    openCountdownTimer = setInterval(tick, 500);
  }

  function stopOpenCountdown() {
    if (openCountdownTimer) {
      clearInterval(openCountdownTimer);
      openCountdownTimer = null;
    }
  }

  // 2. 核心操作事件
  // 設定獲勝人數
  maxWinnersSelect.addEventListener('change', () => {
    const val = parseInt(maxWinnersSelect.value, 10) || 1;
    socket.emit('admin_set_max_winners', { maxWinners: val });
  });

  // 允許開通 (請搶答) / 開放中點擊恢復 / 名額滿時點擊重置下一輪
  openBuzzerBtn.addEventListener('click', () => {
    if (currentRoomStatus === 'FINISHED') {
      socket.emit('admin_reset');
      return;
    }
    if (currentRoomStatus === 'OPEN') {
      // 60秒內關主可再次點擊此按鈕恢復成原來的'⚡ 允許開通 (請搶答)' 並停止 60秒得計時
      stopOpenCountdown();
      socket.emit('admin_reset');
      return;
    }
    socket.emit('admin_open');
  });

  // 3. 監聽後端廣播
  socket.on('room_state', (data) => {
    renderRoomState(data);
  });

  socket.on('group_name_updated', (data) => {
    if (data.groupName) {
      updateGroupNameDisplay(data.groupName);
    }
  });

  socket.on('buzzer_opened', (data) => {
    updateStateDisplay('OPEN', data ? data.openedAt : null);
    winnerList.innerHTML = '';
    emptyWinnerHint.style.display = 'block';
    emptyWinnerHint.innerText = '⚡ 搶答通道已開通！';
    updateWinnersBadge(0, parseInt(maxWinnersSelect.value, 10));
  });

  socket.on('buzz_update', (data) => {
    if (data.winners && data.winners.length > 0) {
      stopOpenCountdown();
    }
    renderWinners(data.winners, data.maxWinners);
    if (data.status) {
      updateStateDisplay(data.status);
    }
  });

  socket.on('buzzer_finished', (data) => {
    stopOpenCountdown();
    updateStateDisplay('FINISHED');
    renderWinners(data.winners, data.maxWinners);
  });

  socket.on('buzzer_reset', (data) => {
    stopOpenCountdown();
    updateStateDisplay('LOCKED');
    winnerList.innerHTML = '';
    emptyWinnerHint.style.display = 'block';
    emptyWinnerHint.innerText = '❄️ 尚未有闖關者搶答成功，等待開通中...';
    updateWinnersBadge(0, parseInt(maxWinnersSelect.value, 10));
  });

  socket.on('user_list_update', (data) => {
    renderUsers(data.users);
  });

  // 4. 渲染函式
  function renderRoomState(state) {
    if (!state) return;
    if (state.groupName) {
      updateGroupNameDisplay(state.groupName);
    }
    if (state.maxWinners) {
      maxWinnersSelect.value = String(state.maxWinners);
    }
    updateStateDisplay(state.status, state.openedAt);
    renderWinners(state.winners, state.maxWinners);
    if (state.users) {
      renderUsers(state.users);
    }
  }

  function updateStateDisplay(status, openedAt) {
    currentRoomStatus = status;
    adminStateBanner.className = 'state-banner ' + status.toLowerCase();
    adminStatusDot.className = 'status-indicator ' + status.toLowerCase();

    if (status === 'LOCKED') {
      stopOpenCountdown();
      adminStatusText.innerText = '當前狀態：[解說待命 ❄️]';
      adminSubStatusText.innerText = '';
      openBuzzerBtn.disabled = false;
      openBuzzerBtn.classList.remove('btn-reset-mode', 'btn-receiving-mode');
      openBuzzerBtn.innerHTML = '<span>⚡ 允許開通 (請搶答)</span>';
    } else if (status === 'OPEN') {
      adminStatusText.innerText = '當前狀態：[搶答進行中 ⚡]';
      openBuzzerBtn.disabled = false;
      openBuzzerBtn.classList.remove('btn-reset-mode');
      openBuzzerBtn.classList.add('btn-receiving-mode');
      openBuzzerBtn.innerHTML = '<span>📡 通道開放接收中...</span>';
      startOpenCountdown(openedAt);
    } else if (status === 'FINISHED') {
      stopOpenCountdown();
      adminStatusText.innerText = '當前狀態：[公佈結果 🏆]';
      adminSubStatusText.innerText = '名額已達上限';
      // 當額滿時，大按鈕直接變身為 1.25 倍高的鮮明重置按鈕，點擊即重置下一輪！
      openBuzzerBtn.disabled = false;
      openBuzzerBtn.classList.remove('btn-receiving-mode');
      openBuzzerBtn.classList.add('btn-reset-mode');
      openBuzzerBtn.innerHTML = '<span>🔄 本輪結束，點此「重置下一輪」</span>';
    }
  }

  function renderWinners(winners, maxLimit) {
    const list = winners || [];
    const limit = maxLimit || parseInt(maxWinnersSelect.value, 10) || 1;
    updateWinnersBadge(list.length, limit);

    if (list.length === 0) {
      winnerList.innerHTML = '';
      emptyWinnerHint.style.display = 'block';
      return;
    }

    emptyWinnerHint.style.display = 'none';
    winnerList.innerHTML = '';



    list.forEach((w) => {
      const item = document.createElement('div');
      item.className = 'winner-item' + (w.rank === 1 ? ' rank-1' : '');

      const deltaText = w.deltaMs !== undefined ? `+${w.deltaMs} ms` : '首位抵達';

      item.innerHTML = `
        <div class="winner-left">
          <div class="winner-rank">${w.rank}</div>
          <div>
            <div class="winner-name">${escapeHtml(w.name)}</div>
            <div style="font-size: 0.75rem; color: rgba(165,216,255,0.6);">ID: ${w.id.substring(0, 6)}...</div>
          </div>
        </div>
        <div class="winner-time">${deltaText}</div>
      `;
      winnerList.appendChild(item);
    });
  }

  function updateWinnersBadge(current, max) {
    winnersCountBadge.innerText = `已錄取: ${current} / ${max} 名`;
  }

  function renderUsers(usersMap) {
    const users = Object.values(usersMap || {});
    onlineCount.innerText = users.length;

    if (users.length === 0) {
      contestantsChips.innerHTML = '<span style="font-size: 0.8rem; color: rgba(165,216,255,0.4);">尚無使用者在線</span>';
      return;
    }

    contestantsChips.innerHTML = users.map(u => `
      <span class="chip-user">👤 ${escapeHtml(u.name || '闖關者')}</span>
    `).join('');
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

})();
