(() => {
  'use strict';

  const DONE_KEY = 'inf_ttt_tut_done_v1';
  const WIN_LINES = [
    [0, 1, 2], [3, 4, 5], [6, 7, 8],
    [0, 3, 6], [1, 4, 7], [2, 5, 8],
    [0, 4, 8], [2, 4, 6]
  ];

  /* 輕量音效（完全獨立，不干擾主程式） */
  const SFX = (() => {
    let ctx = null;
    function tone(freq, dur = 0.08, type = 'sine', vol = 0.06) {
      try {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        if (!ctx) ctx = new AC();
        if (ctx.state === 'suspended') ctx.resume();
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = type;
        o.frequency.value = freq;
        g.gain.setValueAtTime(vol, ctx.currentTime);
        g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + dur);
        o.connect(g);
        g.connect(ctx.destination);
        o.start();
        o.stop(ctx.currentTime + dur);
      } catch (_) {}
    }
    return {
      place: () => tone(520, 0.07, 'triangle', 0.06),
      vanish: () => tone(300, 0.1, 'sine', 0.05),
      rotate: () => { tone(360, 0.08, 'sine', 0.05); setTimeout(() => tone(480, 0.09, 'sine', 0.05), 70); },
      win: () => { tone(523, 0.09, 'triangle', 0.07); setTimeout(() => tone(659, 0.09, 'triangle', 0.07), 90); setTimeout(() => tone(784, 0.16, 'triangle', 0.08), 180); }
    };
  })();

  /* 通用棋盤與重力邏輯（完全隔離） */
  function findWinLine(queue) {
    if (!queue || queue.length < 3) return null;
    const set = new Set(queue);
    for (const line of WIN_LINES) {
      if (set.has(line[0]) && set.has(line[1]) && set.has(line[2])) return line;
    }
    return null;
  }

  function checkWinner(queues, initiator) {
    const xLine = findWinLine(queues.X);
    const oLine = findWinLine(queues.O);
    if (xLine && oLine) {
      return { winner: initiator, line: initiator === 'X' ? xLine : oLine };
    }
    if (xLine) return { winner: 'X', line: xLine };
    if (oLine) return { winner: 'O', line: oLine };
    return null;
  }

  function applyRotateGravity(queues, dir) {
    const pieces = [];
    queues.X.forEach((idx, age) => pieces.push({ sym: 'X', idx, age }));
    queues.O.forEach((idx, age) => pieces.push({ sym: 'O', idx, age }));

    const cols = [[], [], []];
    pieces.forEach((p) => {
      const r = Math.floor(p.idx / 3);
      const c = p.idx % 3;
      const nr = dir === 'cw' ? c : 2 - c;
      const nc = dir === 'cw' ? 2 - r : r;
      cols[nc].push({ ...p, rotR: nr });
    });

    const nextX = [];
    const nextO = [];
    const droppedSet = new Set();

    for (let col = 0; col < 3; col++) {
      // 由底往上保留相對堆疊順序
      cols[col].sort((a, b) => b.rotR - a.rotR);
      cols[col].forEach((p, stackPos) => {
        const finalR = 2 - stackPos;
        const finalIdx = finalR * 3 + col;
        if (finalR > p.rotR) droppedSet.add(finalIdx);
        if (p.sym === 'X') nextX.push({ idx: finalIdx, age: p.age });
        else nextO.push({ idx: finalIdx, age: p.age });
      });
    }

    nextX.sort((a, b) => a.age - b.age);
    nextO.sort((a, b) => a.age - b.age);

    return {
      queues: { X: nextX.map(p => p.idx), O: nextO.map(p => p.idx) },
      droppedSet
    };
  }

  function isDone() {
    try { return localStorage.getItem(DONE_KEY) === '1'; } catch (_) { return false; }
  }

  function markDone() {
    try { localStorage.setItem(DONE_KEY, '1'); } catch (_) {}
    const quick = document.getElementById('btn-lobby-tutorial');
    if (quick) quick.classList.add('is-done');
  }

  /* ===============================================================
     首頁「開始遊戲」模式面板控制
     =============================================================== */
  function initPlaySheet() {
    const modal = document.getElementById('modal-play-modes');
    const openBtn = document.getElementById('btn-lobby-play');
    const closeBtn = document.getElementById('btn-close-play-modes');
    if (!modal || !openBtn) return;

    const open = () => modal.classList.add('open');
    const close = () => modal.classList.remove('open');

    openBtn.addEventListener('click', () => { SFX.place(); open(); });
    closeBtn?.addEventListener('click', close);
    modal.addEventListener('click', (e) => {
      if (e.target === modal) close();
      if (e.target.closest('.mode-option')) close();
    });
  }

  /* ===============================================================
     5 階段互動式新手教學引擎
     =============================================================== */
  const Tutorial = (() => {
    const els = {
      modal: document.getElementById('modal-tutorial'),
      pill: document.getElementById('tut-step-pill'),
      dots: document.getElementById('tut-dots'),
      title: document.getElementById('tut-title'),
      desc: document.getElementById('tut-desc'),
      stageBoard: document.getElementById('tut-stage-board'),
      liveBar: document.getElementById('tut-live-bar'),
      board: document.getElementById('tut-board'),
      rotBar: document.getElementById('tut-rot-bar'),
      btnCCW: document.getElementById('btn-tut-ccw'),
      btnCW: document.getElementById('btn-tut-cw'),
      rulesCards: document.getElementById('tut-rules-cards'),
      feedback: document.getElementById('tut-feedback'),
      btnSkip: document.getElementById('btn-tut-skip'),
      btnReset: document.getElementById('btn-tut-reset'),
      btnNext: document.getElementById('btn-tut-next')
    };

    let stage = 0; // 0..4 對應第 1..5 階段
    let queues = { X: [], O: [] };
    let targetCell = null;
    let targetRot = null;
    let winLine = null;
    let stageSolved = false;
    let animating = false;
    let aiTimer = null;

    // 第 5 階段實戰狀態
    let turn = 'X';
    let cooldown = { X: 0, O: 0 };
    let matchOver = false;
    let matchResult = null; // 'X' | 'O'

    function clearTimers() {
      if (aiTimer) { clearTimeout(aiTimer); aiTimer = null; }
    }

    function setFeedback(text = '', type = '') {
      els.feedback.textContent = text;
      els.feedback.className = `tut-feedback ${type ? `show ${type}` : ''}`.trim();
    }

    function updateProgress() {
      els.pill.textContent = `步驟 ${stage + 1} / 5`;
      els.dots.querySelectorAll('.tut-dot').forEach((d, idx) => {
        d.classList.toggle('active', idx === stage);
        d.classList.toggle('done', idx < stage);
      });
    }

    function renderBoard(opts = {}) {
      const { vanishingIdx = null, droppedSet = null, placedIdx = null } = opts;
      const xMap = new Map(queues.X.map((idx, i) => [idx, i]));
      const oMap = new Map(queues.O.map((idx, i) => [idx, i]));
      const winSet = new Set(winLine || []);

      const showOldestX = queues.X.length === 3 && (stage === 1 || stage === 4) && !winLine;
      const showOldestO = queues.O.length === 3 && stage === 4 && !winLine;
      const oldestX = showOldestX ? queues.X[0] : -1;
      const oldestO = showOldestO ? queues.O[0] : -1;

      els.board.innerHTML = '';
      for (let i = 0; i < 9; i++) {
        const cell = document.createElement('button');
        cell.type = 'button';
        cell.className = 'tut-cell';
        cell.dataset.idx = String(i);

        let sym = null;
        if (xMap.has(i)) sym = 'X';
        else if (oMap.has(i)) sym = 'O';

        if (sym) {
          cell.classList.add(sym === 'X' ? 'has-x' : 'has-o');
          const mark = document.createElement('span');
          mark.className = 'tut-mark';
          mark.textContent = sym === 'X' ? '✕' : '○';
          if (placedIdx === i) mark.classList.add('anim-pop');
          if (droppedSet && droppedSet.has(i)) mark.classList.add('anim-drop');
          cell.appendChild(mark);
        } else if (vanishingIdx === i) {
          const ghost = document.createElement('span');
          ghost.className = 'tut-mark anim-vanish';
          ghost.textContent = '✕';
          cell.appendChild(ghost);
        }

        if (i === oldestX || i === oldestO) {
          cell.classList.add('is-oldest');
          const tag = document.createElement('span');
          tag.className = 'tut-old-badge';
          tag.textContent = '將消失';
          cell.appendChild(tag);
        }

        if (targetCell === i && !stageSolved) {
          cell.classList.add('is-target');
        }
        if (winSet.has(i)) {
          cell.classList.add('is-win');
        }

        const clickable =
          !animating &&
          !sym &&
          (
            (stage < 3 && !stageSolved && i === targetCell) ||
            (stage === 4 && !matchOver && turn === 'X')
          );

        if (!clickable) cell.disabled = true;
        cell.addEventListener('click', () => handleCellClick(i));
        els.board.appendChild(cell);
      }

      syncRotButtons();
    }

    function syncRotButtons() {
      const showRot = stage === 2 || stage === 4;
      els.rotBar.classList.toggle('show', showRot);
      if (!showRot) return;

      els.btnCCW.classList.remove('is-target');
      els.btnCW.classList.remove('is-target');

      if (stage === 2) {
        els.btnCCW.disabled = true;
        els.btnCW.disabled = stageSolved || animating;
        if (!stageSolved) els.btnCW.classList.add('is-target');
      } else if (stage === 4) {
        const canRot = !animating && !matchOver && turn === 'X' && queues.X.length >= 2 && cooldown.X === 0;
        els.btnCCW.disabled = !canRot;
        els.btnCW.disabled = !canRot;
      }
    }

    function updateLiveBar() {
      if (stage !== 4) {
        els.liveBar.classList.remove('show');
        return;
      }
      els.liveBar.classList.add('show');
      if (matchOver) {
        els.liveBar.textContent = matchResult === 'X' ? '🏆 你贏下了實戰局！' : '🤖 AI 險勝這局，再試一次吧！';
        return;
      }
      if (turn === 'O') {
        els.liveBar.textContent = '🤖 簡單 AI 思考中...';
        return;
      }
      if (cooldown.X > 0) {
        els.liveBar.textContent = '你的回合（✕）· 旋轉冷卻中，請落子';
      } else if (queues.X.length === 3) {
        els.liveBar.textContent = '你的回合（✕）· 落子會消掉閃爍棋子，或點擊旋轉';
      } else if (queues.X.length === 2) {
        els.liveBar.textContent = '你的回合（✕）· 已解鎖左右旋轉！';
      } else {
        els.liveBar.textContent = '你的回合（✕）· 點擊空格落子';
      }
    }

    function loadStage(idx) {
      clearTimers();
      stage = idx;
      animating = false;
      stageSolved = false;
      winLine = null;
      targetCell = null;
      targetRot = null;
      matchOver = false;
      matchResult = null;
      setFeedback();
      updateProgress();

      const isRuleCardStage = stage === 3;
      els.stageBoard.style.display = isRuleCardStage ? 'none' : 'flex';
      els.rulesCards.classList.toggle('show', isRuleCardStage);
      els.btnReset.style.display = stage === 4 ? 'inline-flex' : 'none';

      if (stage === 0) {
        els.title.textContent = '第 1 步：基本落子與連線';
        els.desc.textContent = '點擊發光的空格放下 ✕，橫、直、斜連成 3 顆即獲勝。';
        queues = { X: [0, 4], O: [1, 3] };
        targetCell = 8;
        els.btnNext.textContent = '請先操作棋盤';
        els.btnNext.disabled = true;
      } else if (stage === 1) {
        els.title.textContent = '第 2 步：最多三子、下四消一';
        els.desc.textContent = '每人最多留 3 顆棋。下第 4 顆時，標記「將消失」的最舊棋子會自動退場。';
        queues = { X: [1, 4, 6], O: [0, 3] }; // 下在 2 → 1 消失 → 2-4-6 斜線勝
        targetCell = 2;
        els.btnNext.textContent = '請先操作棋盤';
        els.btnNext.disabled = true;
      } else if (stage === 2) {
        els.title.textContent = '第 3 步：重力旋轉翻盤';
        els.desc.textContent = '按下「↻ 右轉」，整個棋盤順時針轉 90° 後所有棋子會往下墜落！';
        queues = { X: [2, 4, 8], O: [3, 6] }; // 右轉後 X 壓成 6-7-8 底排勝
        targetRot = 'cw';
        els.btnNext.textContent = '請點擊「↻ 右轉」';
        els.btnNext.disabled = true;
      } else if (stage === 3) {
        els.title.textContent = '第 4 步：必知特殊規則';
        els.desc.textContent = '記住這三條就能直接上戰場：';
        stageSolved = true;
        els.btnNext.textContent = '進入 AI 實戰 →';
        els.btnNext.disabled = false;
      } else if (stage === 4) {
        els.title.textContent = '第 5 步：實戰練習（簡單 AI）';
        els.desc.textContent = '結合「三子循環＋重力旋轉」，擊敗簡單 AI 完成教學！';
        queues = { X: [], O: [] };
        turn = 'X';
        cooldown = { X: 0, O: 0 };
        els.btnNext.textContent = '完成教學並開始';
        els.btnNext.disabled = true;
      }

      updateLiveBar();
      if (!isRuleCardStage) renderBoard();
    }

    function handleCellClick(idx) {
      if (animating) return;

      // 第 1 階段：基本連線
      if (stage === 0 && idx === targetCell && !stageSolved) {
        queues.X.push(idx);
        winLine = [0, 4, 8];
        stageSolved = true;
        SFX.win();
        renderBoard({ placedIdx: idx });
        setFeedback('漂亮！三顆連成一線即獲勝。', 'ok');
        els.btnNext.textContent = '下一步：三子限制 →';
        els.btnNext.disabled = false;
        return;
      }

      // 第 2 階段：下四消一
      if (stage === 1 && idx === targetCell && !stageSolved) {
        const vanished = queues.X.shift();
        queues.X.push(idx);
        winLine = [2, 4, 6];
        stageSolved = true;
        SFX.vanish();
        setTimeout(() => SFX.win(), 120);
        renderBoard({ vanishingIdx: vanished, placedIdx: idx });
        setFeedback('掌握精髓了！最舊棋子退場，剩下兩顆與新棋連成斜線！', 'ok');
        els.btnNext.textContent = '下一步：重力旋轉 →';
        els.btnNext.disabled = false;
        return;
      }

      // 第 5 階段：實戰落子
      if (stage === 4 && !matchOver && turn === 'X') {
        executeMatchMove('X', idx);
      }
    }

    function performRotation(dir, sym) {
      if (animating) return;
      animating = true;
      SFX.rotate();

      els.board.classList.add(dir === 'cw' ? 'spin-cw' : 'spin-ccw');
      syncRotButtons();

      setTimeout(() => {
        els.board.classList.remove('spin-cw', 'spin-ccw');
        const res = applyRotateGravity(queues, dir);
        queues = res.queues;
        animating = false;

        if (stage === 2) {
          winLine = [6, 7, 8];
          stageSolved = true;
          SFX.win();
          renderBoard({ droppedSet: res.droppedSet });
          setFeedback('太漂亮了！原本分散在三列的棋子隨重力一壓直接底排逆轉。', 'ok');
          els.btnNext.textContent = '下一步：特殊規則 →';
          els.btnNext.disabled = false;
          return;
        }

        if (stage === 4) {
          cooldown[sym] = 1;
          const result = checkWinner(queues, sym);
          if (result) {
            finishMatch(result, { droppedSet: res.droppedSet });
          } else {
            turn = sym === 'X' ? 'O' : 'X';
            renderBoard({ droppedSet: res.droppedSet });
            updateLiveBar();
            if (turn === 'O') scheduleAI();
          }
        }
      }, 280);
    }

    function executeMatchMove(sym, idx) {
      let vanished = null;
      if (queues[sym].length >= 3) {
        vanished = queues[sym].shift();
        SFX.vanish();
      } else {
        SFX.place();
      }
      queues[sym].push(idx);
      if (cooldown[sym] > 0) cooldown[sym]--;

      const result = checkWinner(queues, sym);
      if (result) {
        finishMatch(result, { placedIdx: idx, vanishingIdx: sym === 'X' ? vanished : null });
        return;
      }

      turn = sym === 'X' ? 'O' : 'X';
      renderBoard({ placedIdx: idx, vanishingIdx: sym === 'X' ? vanished : null });
      updateLiveBar();
      if (turn === 'O') scheduleAI();
    }

    function finishMatch(result, renderOpts) {
      matchOver = true;
      matchResult = result.winner;
      winLine = result.line;
      stageSolved = true;
      renderBoard(renderOpts);
      updateLiveBar();

      if (result.winner === 'X') {
        SFX.win();
        markDone();
        setFeedback('🎉 恭喜通關！你已經完全掌握核心玩法，準備上戰場吧！', 'ok');
        els.btnNext.textContent = '開始正式對戰';
        els.btnNext.disabled = false;
      } else {
        setFeedback('差一點點！可以點左邊「重來本關」再挑戰，或直接進入大廳。', 'warn');
        els.btnNext.textContent = '進入正式大廳';
        els.btnNext.disabled = false;
      }
    }

    /* 簡單 AI：讓新手體驗真實互動，同時留出好玩的破綻 */
    function scheduleAI() {
      clearTimers();
      aiTimer = setTimeout(() => {
        if (stage !== 4 || matchOver || turn !== 'O') return;
        const occupied = new Set([...queues.X, ...queues.O]);
        const empties = [];
        for (let i = 0; i < 9; i++) if (!occupied.has(i)) empties.push(i);
        if (!empties.length) return;

        // 1. 偶爾（35%）直接收掉必勝落點
        for (const c of empties) {
          const sim = queues.O.length >= 3 ? [...queues.O.slice(1), c] : [...queues.O, c];
          if (findWinLine(sim) && Math.random() < 0.35) {
            executeMatchMove('O', c);
            return;
          }
        }

        // 2. 偶爾（45%）防守玩家的真二連線
        const xActive = queues.X.length >= 3 ? queues.X.slice(1) : queues.X;
        for (const c of empties) {
          if (findWinLine([...xActive, c]) && Math.random() < 0.45) {
            executeMatchMove('O', c);
            return;
          }
        }

        // 3. 偶爾（18%）使用安全旋轉增加趣味
        if (queues.O.length >= 2 && cooldown.O === 0 && Math.random() < 0.18) {
          const dir = Math.random() < 0.5 ? 'cw' : 'ccw';
          const sim = applyRotateGravity(queues, dir).queues;
          const res = checkWinner(sim, 'O');
          if (!res || res.winner === 'O') {
            performRotation(dir, 'O');
            return;
          }
        }

        // 4. 隨機挑一格落子
        const pick = empties[Math.floor(Math.random() * empties.length)];
        executeMatchMove('O', pick);
      }, 480);
    }

    function open(startStage = 0) {
      if (!els.modal) return;
      document.getElementById('modal-rules')?.classList.remove('open');
      document.getElementById('modal-play-modes')?.classList.remove('open');
      els.modal.classList.add('open');
      loadStage(startStage);
    }

    function close(markSeen = true) {
      clearTimers();
      if (markSeen) markDone();
      els.modal?.classList.remove('open');
    }

    function isLobbyIdle() {
      if (new URLSearchParams(location.search).has('room')) return false;
      if (document.getElementById('screen-game')?.classList.contains('active')) return false;
      const busyIds = ['modal-welcome', 'modal-online', 'modal-quickmatch', 'modal-admin', 'modal-announcement', 'modal-play-modes', 'modal-tutorial'];
      return !busyIds.some(id => document.getElementById(id)?.classList.contains('open'));
    }

    function init() {
      if (!els.modal) return;

      if (isDone()) {
        document.getElementById('btn-lobby-tutorial')?.classList.add('is-done');
      }

      els.btnCW.addEventListener('click', () => {
        if (stage === 2 && !stageSolved) performRotation('cw', 'X');
        else if (stage === 4 && !matchOver && turn === 'X') performRotation('cw', 'X');
      });
      els.btnCCW.addEventListener('click', () => {
        if (stage === 4 && !matchOver && turn === 'X') performRotation('ccw', 'X');
      });

      els.btnSkip.addEventListener('click', () => close(true));
      els.btnReset.addEventListener('click', () => { SFX.place(); loadStage(stage); });
      els.btnNext.addEventListener('click', () => {
        if (els.btnNext.disabled) return;
        SFX.place();
        if (stage < 4) loadStage(stage + 1);
        else close(true);
      });

      // 所有重新觀看入口
      ['btn-lobby-tutorial', 'btn-dock-tutorial', 'btn-replay-tutorial'].forEach((id) => {
        document.getElementById(id)?.addEventListener('click', () => {
          SFX.place();
          open(0);
        });
      });

      // 新玩家首次進站：避開好友連結與歡迎視窗，大廳空閒時自動引導一次
      if (!isDone()) {
        const tryAutoOpen = () => {
          if (!isDone() && isLobbyIdle()) open(0);
        };
        setTimeout(tryAutoOpen, 900);
        document.getElementById('btn-welcome-guest')?.addEventListener('click', () => {
          setTimeout(tryAutoOpen, 320);
        });
      }
    }

    return { init, open, close };
  })();

  window.addEventListener('DOMContentLoaded', () => {
    initPlaySheet();
    Tutorial.init();
  });
})();
