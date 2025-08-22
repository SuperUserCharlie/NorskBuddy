(function(){
  const $ = (sel, root=document) => root.querySelector(sel);
  const $$ = (sel, root=document) => Array.from(root.querySelectorAll(sel));
  const state = {
    items: [],
    lesson: [],
    curIndex: 0,
    ttsReady: false,
    level: 'A1',
    stats: {seen:0, mastered:0, streak:0, totalReviews:0}
  };

  // Persistent store
  const storeKey = 'norskbuddy_v1';
  function loadStore(){
    try {
      const raw = localStorage.getItem(storeKey);
      if(!raw){
        // initialize with starter items
        state.items = window.STARTER_ITEMS.map(x => ({
          ...x, EF:2.5, interval:0, due:Date.now(), reps:0, lapses:0
        }));
        saveStore();
      } else {
        Object.assign(state, JSON.parse(raw));
      }
    } catch(e){
      console.error('loadStore error', e);
    }
  }
  function saveStore(){
    localStorage.setItem(storeKey, JSON.stringify({
      items: state.items,
      level: state.level,
      stats: state.stats
    }));
    renderStats();
  }

  // Adaptive selection: blend due items + new items
  function pickLesson(n=8){
    const now = Date.now();
    const due = state.items.filter(x => x.due <= now).sort((a,b)=>a.due-b.due);
    const unseen = state.items.filter(x => x.reps === 0);
    const mix = [];
    // prioritize 60% due, 40% new
    const dueCount = Math.min(Math.ceil(n*0.6), due.length);
    mix.push(...due.slice(0, dueCount));
    const newCount = n - mix.length;
    mix.push(...unseen.slice(0, newCount));
    // fill rest by nearest due
    if(mix.length < n){
      const rest = state.items
        .filter(x => !mix.includes(x))
        .sort((a,b)=>a.due-b.due)
        .slice(0, n-mix.length);
      mix.push(...rest);
    }
    state.lesson = mix;
    state.curIndex = 0;
    renderLesson();
  }

  // Simplified SM-2 update
  function updateSM2(card, quality){
    // quality: 0,3,4,5 from the grade buttons
    card.reps = (card.reps||0) + 1;
    if(quality < 3){
      card.lapses = (card.lapses||0) + 1;
      card.interval = 1;
    } else {
      if(card.reps === 1){
        card.interval = 1;
      } else if(card.reps === 2){
        card.interval = 3;
      } else {
        card.interval = Math.round(card.interval * card.EF);
      }
      // EF update per SM-2
      card.EF = (card.EF || 2.5) + (0.1 - (5 - quality)*(0.08 + (5 - quality)*0.02));
      if(card.EF < 1.3) card.EF = 1.3;
    }
    // schedule next due (days → ms)
    const days = Math.max(1, card.interval);
    card.due = Date.now() + days*24*60*60*1000;
    // Stats
    state.stats.totalReviews += 1;
    if(card.interval >= 21) state.stats.mastered = (state.stats.mastered||0) + 1;
    saveStore();
  }

  // CEFR-ish level heuristic based on mastered count
  function recomputeLevel(){
    const m = state.stats.mastered || 0;
    const levels = [
      {name:'A1', threshold:0},
      {name:'A2', threshold:30},
      {name:'B1', threshold:120},
      {name:'B2', threshold:300},
      {name:'C1', threshold:600},
      {name:'C2', threshold:1000}
    ];
    let lvl = levels[0].name;
    for(const L of levels){
      if(m >= L.threshold) lvl = L.name;
    }
    state.level = lvl;
    $('#levelPill').textContent = 'Level: ' + lvl;
  }

  // UI: Tabs
  $$('.tab').forEach(btn => {
    btn.addEventListener('click', () => {
      $$('.tab').forEach(b=>{b.classList.remove('active'); b.setAttribute('aria-selected','false');});
      btn.classList.add('active'); btn.setAttribute('aria-selected','true');
      const tab = btn.dataset.tab;
      $$('.panel').forEach(p => p.classList.remove('active'));
      $('#'+tab).classList.add('active');
      if(tab==='learn') renderLesson();
      if(tab==='review') renderReview();
      if(tab==='profile') { renderStats(); recomputeLevel(); }
    });
  });

  // Lesson UI
  function renderLesson(){
    const el = $('#lessonContainer');
    if(!state.lesson.length){ pickLesson(); }
    const card = state.lesson[state.curIndex];
    if(!card){ el.innerHTML = '<p>All caught up! Go to <span class="kbd">Games</span> or add words in <span class="kbd">Profile</span>.</p>'; return; }
    el.innerHTML = `
      <div class="mini-meta muted small">${state.curIndex+1} / ${state.lesson.length} • ${card.cat}</div>
      <div class="flashcard" id="lessonFlash">
        <div class="front" lang="no">${card.no}</div>
        <div class="back">${card.en}</div>
      </div>
      <div class="grade-row">
        <button data-q="0" class="ghost">Again</button>
        <button data-q="3" class="ghost">Hard</button>
        <button data-q="4" class="primary">Good</button>
        <button data-q="5" class="primary strong">Easy</button>
        <button id="btnSpeak" class="ghost" title="Hear it">🔊</button>
      </div>
    `;
    $('#lessonFlash').addEventListener('click', e => {
      $('#lessonFlash').classList.toggle('flipped');
    });
    $$('#learn .grade-row button[data-q]').forEach(b => {
      b.addEventListener('click', () => {
        updateSM2(card, parseInt(b.dataset.q,10));
        state.curIndex = Math.min(state.curIndex+1, state.lesson.length);
        if(state.curIndex >= state.lesson.length){ pickLesson(); } else { renderLesson(); }
        recomputeLevel();
      });
    });
    $('#btnSpeak')?.addEventListener('click', ()=> speak(card.no, 'nb-NO'));
  }

  $('#btnNext').addEventListener('click', () => {
    state.curIndex = Math.min(state.curIndex+1, state.lesson.length-1);
    renderLesson();
  });
  $('#btnPrev').addEventListener('click', () => {
    state.curIndex = Math.max(0, state.curIndex-1);
    renderLesson();
  });

  // Games
  $$('#games .game-tile').forEach(tile => {
    tile.addEventListener('click', () => startGame(tile.dataset.game));
  });

  function startGame(kind){
    const c = $('#gameContainer');
    if(kind==='flashcards') return renderGameFlash();
    if(kind==='multipleChoice') return renderGameMC();
    if(kind==='typing') return renderGameTyping();
    if(kind==='listening') return renderGameListening();
    c.innerHTML = '<p>Unknown game.</p>';
  }

  function sample(n=6){
    const pool = [...state.items];
    for(let i=pool.length-1;i>0;i--){
      const j = Math.floor(Math.random()*(i+1));
      [pool[i],pool[j]] = [pool[j],pool[i]];
    }
    return pool.slice(0,n);
  }

  function renderGameFlash(){
    const c = $('#gameContainer');
    const items = sample(1);
    const card = items[0];
    c.innerHTML = '';
    const tpl = document.getElementById('tplFlashcard').content.cloneNode(true);
    tpl.querySelector('.front').textContent = card.no;
    tpl.querySelector('.back').textContent = card.en;
    tpl.querySelector('.flashcard').addEventListener('click', e=>{
      e.currentTarget.classList.toggle('flipped');
    });
    tpl.querySelectorAll('[data-q]').forEach(b=>{
      b.addEventListener('click', ()=>{
        updateSM2(card, parseInt(b.dataset.q,10));
        renderGameFlash();
      });
    });
    c.appendChild(tpl);
  }

  function renderGameMC(){
    const c = $('#gameContainer');
    const items = sample(4);
    const correct = items[0];
    const options = items.map(x=>x.en).sort(()=>Math.random()-0.5);
    c.innerHTML = `
      <div><span class="muted small">Choose the meaning</span>
      <h3 lang="no">${correct.no}</h3>
      <div class="actions"><button id="mcSpeak" class="ghost">🔊 Listen</button></div>
      <div class="quiz-options"></div>
      </div>`;
    $('#mcSpeak').addEventListener('click', ()=> speak(correct.no, 'nb-NO'));
    const box = c.querySelector('.quiz-options');
    options.forEach(opt=>{
      const b = document.createElement('button');
      b.textContent = opt;
      b.addEventListener('click', ()=>{
        if(opt===correct.en){
          b.classList.add('correct');
          updateSM2(correct, 5);
          setTimeout(renderGameMC, 600);
        } else {
          b.classList.add('wrong');
          updateSM2(correct, 0);
        }
      });
      box.appendChild(b);
    });
  }

  function renderGameTyping(){
    const c = $('#gameContainer');
    const [item] = sample(1);
    c.innerHTML = `
      <div><span class="muted small">Type the English meaning</span>
      <h3 lang="no">${item.no}</h3>
      <input id="typeIn" placeholder="Type here..." autocomplete="off"/>
      <div class="actions"><button id="typeCheck" class="primary">Check</button></div>
      <div id="typeFeedback" class="small"></div>
      </div>`;
    $('#typeCheck').addEventListener('click', ()=>{
      const v = $('#typeIn').value.trim().toLowerCase();
      const correct = item.en.toLowerCase();
      if(v === correct){
        $('#typeFeedback').textContent = '✅ Correct!';
        updateSM2(item, 5);
        setTimeout(renderGameTyping, 700);
      } else {
        $('#typeFeedback').textContent = `❌ "${item.en}"`;
        updateSM2(item, 0);
      }
    });
  }

  function renderGameListening(){
    const c = $('#gameContainer');
    const items = sample(4);
    const correct = items[0];
    c.innerHTML = `
      <div><span class="muted small">Listen and choose the correct English meaning</span>
      <div class="actions"><button id="listenPlay" class="primary">Play ▶</button></div>
      <div class="quiz-options"></div>
      </div>`;
    $('#listenPlay').addEventListener('click', ()=> speak(correct.no, 'nb-NO'));
    const box = c.querySelector('.quiz-options');
    const options = items.map(x=>x.en).sort(()=>Math.random()-0.5);
    options.forEach(opt=>{
      const b = document.createElement('button');
      b.textContent = opt;
      b.addEventListener('click', ()=>{
        if(opt===correct.en){
          b.classList.add('correct');
          updateSM2(correct, 5);
          setTimeout(renderGameListening, 600);
        } else {
          b.classList.add('wrong');
          updateSM2(correct, 0);
        }
      });
      box.appendChild(b);
    });
  }

  // Review tab: show due items one by one as flashcards
  function renderReview(){
    const due = state.items.filter(x => x.due <= Date.now()).sort((a,b)=>a.due-b.due);
    const c = $('#reviewContainer');
    if(due.length===0){
      c.innerHTML = '<p>Nothing due. 🎉</p>';
      return;
    }
    const card = due[0];
    c.innerHTML = `
      <div class="flashcard" id="revFlash">
        <div class="front" lang="no">${card.no}</div>
        <div class="back">${card.en}</div>
      </div>
      <div class="grade-row">
        <button data-q="0" class="ghost">Again</button>
        <button data-q="3" class="ghost">Hard</button>
        <button data-q="4" class="primary">Good</button>
        <button data-q="5" class="primary strong">Easy</button>
        <button id="revSpeak" class="ghost" title="Hear it">🔊</button>
      </div>`;
    $('#revFlash').addEventListener('click', ()=>$('#revFlash').classList.toggle('flipped'));
    $$('#review .grade-row button[data-q]').forEach(b=>{
      b.addEventListener('click', ()=>{
        updateSM2(card, parseInt(b.dataset.q,10));
        renderReview();
        recomputeLevel();
      });
    });
    $('#revSpeak')?.addEventListener('click', ()=> speak(card.no, 'nb-NO'));
  }

  // Profile
  function renderStats(){
    recomputeLevel();
    const total = state.items.length;
    const learned = state.items.filter(x=>x.reps>0).length;
    const due = state.items.filter(x=>x.due<=Date.now()).length;
    const mastered = state.stats.mastered || 0;
    const list = $('#statsList');
    if(!list) return;
    list.innerHTML = `
      <li>Total items: ${total}</li>
      <li>Seen: ${learned}</li>
      <li>Due today: ${due}</li>
      <li>Mastered (interval ≥ 21d): ${mastered}</li>
      <li>Total reviews: ${state.stats.totalReviews}</li>`;
  }

  // Add custom words
  $('#addForm')?.addEventListener('submit', (e)=>{
    e.preventDefault();
    const no = $('#inNo').value.trim();
    const en = $('#inEn').value.trim();
    const cat = $('#inCat').value;
    if(!no || !en) return;
    const id = String(Date.now());
    state.items.push({id,no,en,cat,EF:2.5,interval:0,due:Date.now(),reps:0,lapses:0});
    saveStore();
    $('#inNo').value=''; $('#inEn').value='';
    alert('Added! It’ll appear in lessons and review.');
  });

  // Export/Import
  $('#btnExport')?.addEventListener('click', ()=>{
    const blob = new Blob([JSON.stringify({items:state.items,stats:state.stats,level:state.level},null,2)], {type:'application/json'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'norskbuddy_progress.json';
    a.click();
    URL.revokeObjectURL(url);
  });
  $('#importFile')?.addEventListener('change', (e)=>{
    const file = e.target.files[0];
    if(!file) return;
    const reader = new FileReader();
    reader.onload = ()=>{
      try {
        const data = JSON.parse(reader.result);
        if(data.items) state.items = data.items;
        if(data.stats) state.stats = data.stats;
        if(data.level) state.level = data.level;
        saveStore();
        alert('Imported!');
        pickLesson();
        renderStats();
      } catch(err){
        alert('Import failed.');
      }
    };
    reader.readAsText(file);
  });

  // TTS
  function speak(text, lang='nb-NO'){
    if(!('speechSynthesis' in window)){ return; }
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = lang;
    window.speechSynthesis.speak(utter);
  }
  function checkTTS(){
    if(!('speechSynthesis' in window)){
      $('#ttsStatus').innerHTML = 'TTS: <em>not supported</em>';
    } else {
      const voices = speechSynthesis.getVoices();
      const hasNb = voices.some(v => (v.lang||'').toLowerCase().startsWith('nb'));
      $('#ttsStatus').textContent = 'TTS: ' + (hasNb ? 'Norwegian voice detected' : 'Available');
      state.ttsReady = true;
    }
  }
  window.speechSynthesis?.addEventListener('voiceschanged', checkTTS);

  // Init
  loadStore();
  pickLesson();
  renderStats();
  checkTTS();
})();