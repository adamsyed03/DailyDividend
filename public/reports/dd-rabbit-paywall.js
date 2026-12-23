/* Rabbit Hole paywall.
   Guests (not logged in, /access answers 401): page 1 only.
   Free tier: ONE full rabbit hole per day (reader's local date); every other
   rabbit hole shows page 1 only. Pro members read everything.
   The day's free read is spent the moment a reader moves past page 1 of a
   rabbit hole (POST /api/rabbit-holes/unlock) — opening covers is free.
   Server keeps the record per account, so it holds across devices.
   The server only SENDS the pages a reader may see. Locked ones arrive as
   .dd-locked placeholders holding a .dd-lock-card, and the reader is described
   in window.DD_REPORT_ACCESS. This script fills each lock card with WHY the
   page is locked for this reader and the matching button (sign up / use
   today's free read / Go Pro). When access grows (free read claimed, Pro
   confirmed) it reloads the page so the server sends the newly unlocked pages.
   Inside the app (iframe) the buttons ask index.html to act (dd:lock-action),
   since the sandboxed frame can't navigate the top window itself. */

/* The DD logo at the top of every Rabbit Hole goes to the home page. Each
   article format marks the logo differently: .mast .logo (page format),
   .brand .dd (slide format), p.brand (card format, on the cover). Inside the
   app it asks index.html to close the reader and go home (dd:go-home);
   opened on its own, it goes to /. Stops the click reaching the deck, whose
   tap-to-turn-the-page handlers would otherwise also fire. A new article
   whose logo uses other markup needs its selector added here. */
(function(){
  var logo=document.querySelector('.mast .logo, .brand .dd, p.brand');
  if(!logo)return;
  var inFrame=window.parent!==window;
  function goHome(event){
    event.preventDefault();event.stopPropagation();
    if(inFrame){window.parent.postMessage({type:'dd:go-home'},window.location.origin);return;}
    window.location.href='/';
  }
  logo.setAttribute('role','link');
  logo.setAttribute('tabindex','0');
  logo.setAttribute('aria-label','Daily Dividend home');
  logo.title='Daily Dividend home';
  logo.style.cursor='pointer';
  /* The slide format's top bar (.chrome) has pointer-events:none so taps fall
     through to the deck; the logo itself has to take them. */
  logo.style.pointerEvents='auto';
  logo.addEventListener('click',goHome);
  logo.addEventListener('keydown',function(event){if(event.key==='Enter'||event.key===' ')goHome(event);});
})();

(function(){
  var deck=document.getElementById('deck');
  if(!deck)return;

  /* Every <section> in the deck is a page: the same rule the server uses when
     it cuts locked pages. Reports are built as .slide/.card (vertical) or
     .page (sideways pager on phones, stacked on laptops). */
  var pages=Array.prototype.slice.call(deck.querySelectorAll('section'));
  if(pages.length<2)return;

  var slugMatch=/\/([a-z0-9-]+)\.html$/i.exec(window.location.pathname);
  var slug=slugMatch?slugMatch[1].toLowerCase():'';
  var served=window.DD_REPORT_ACCESS&&typeof window.DD_REPORT_ACCESS==='object'?window.DD_REPORT_ACCESS:null;
  /* How many pages the server actually sent in full. */
  var sentPages=served&&served.allowed?Math.min(pages.length,served.allowed):pages.length;
  var RESUME_KEY='dd-rh-resume';
  var inFrame=window.parent!==window;

  var statusReady=false;
  var subscriptionActive=false;   // Pro member
  var unlocked=false;             // this is today's free read (every page open)
  var freeAvailable=false;        // today's free read not yet used
  var freeSlug=null;              // which rabbit hole today's free read went on
  var guest=false;                // not logged in: page 1 only
  var claiming=false;
  var parentManaged=false;        // the app (index.html) answered: it handles the buttons
  var titles={};                  // slug -> title, sent by the app
  var attemptedBeyondPreview=false;
  var lockSeenSent=false;
  var touchStartX=null,touchStartY=null;

  function localDateKey(){
    var d=new Date();
    return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
  }
  function esc(text){
    return String(text==null?'':text).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];});
  }

  function paymentPath(){
    var returnTo='/';
    try{
      if(inFrame&&window.parent.location.origin===window.location.origin){
        returnTo=window.parent.location.pathname+window.parent.location.search;
      }
    }catch(error){}
    return '/subscribe?returnTo='+encodeURIComponent(returnTo);
  }

  /* All values are set explicitly: each report has its own global styles
     (buttons, p, fonts, .inner layouts) that would otherwise leak in. */
  var style=document.createElement('style');
  style.textContent='\
    .dd-free-toast{position:fixed;left:50%;top:calc(max(18px,env(safe-area-inset-top)) + 58px);z-index:2147483646;transform:translate(-50%,-16px);opacity:0;pointer-events:none;width:max-content;max-width:calc(100% - 32px);padding:11px 16px;border-radius:999px;background:#f8f5ed;color:#10110f;font:600 13px/1.35 Arial,sans-serif;box-shadow:0 12px 34px rgba(0,0,0,.28);text-align:center;transition:opacity .25s ease,transform .25s ease}\
    .dd-free-toast.show{opacity:1;transform:translate(-50%,0)}\
    section.dd-locked{display:flex!important;align-items:center!important;justify-content:center!important;min-height:100svh}\
    section.dd-locked.dd-locked-extra{height:0!important;min-height:0!important;padding:0!important;margin:0!important;border:0!important;overflow:hidden!important}\
    .dd-locked .dd-locked-slide{display:flex!important;align-items:center!important;justify-content:center!important;width:100%!important;max-width:none!important;height:auto!important;min-height:0!important;margin:0 auto!important;padding:28px 0!important;opacity:1!important;transform:none!important;filter:none!important;grid-template-columns:none!important;gap:0!important}\
    .dd-lock-card{position:relative;box-sizing:border-box;width:min(400px,calc(100vw - 36px));margin:0 auto;padding:30px 26px 24px;border-radius:26px;background:#f8f5ed;color:#10110f;text-align:center;font-family:Arial,Helvetica,sans-serif;font-weight:400;letter-spacing:normal;text-transform:none;box-shadow:0 30px 80px -24px rgba(0,0,0,.5),0 0 0 1px rgba(16,17,15,.07);cursor:default;animation:dd-lock-in .5s cubic-bezier(.2,.7,.3,1) both}\
    @keyframes dd-lock-in{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:none}}\
    .dd-lock-badge{position:relative;width:78px;height:78px;margin:0 auto 20px;border-radius:50%;background:#10110f;color:#f8f5ed;display:flex;align-items:center;justify-content:center}\
    .dd-lock-badge::after{content:"";position:absolute;inset:-8px;border-radius:50%;border:1.5px solid rgba(22,117,70,.4)}\
    .dd-lock-badge svg{width:34px;height:34px;display:block}\
    .dd-lock-k{font:800 10px/1.3 Arial,sans-serif;letter-spacing:.18em;text-transform:uppercase;color:#167546;margin:0 0 10px}\
    .dd-lock-h{font-family:Georgia,"Times New Roman",serif;font-weight:400;font-size:clamp(24px,6.6vw,30px);line-height:1.08;letter-spacing:-.02em;color:#10110f;margin:0 0 12px;text-wrap:balance}\
    .dd-lock-p{font:400 14px/1.55 Arial,sans-serif;color:#56564f;margin:0 0 16px;text-wrap:pretty}\
    .dd-lock-p b{color:#10110f;font-weight:700}\
    .dd-lock-meter{display:flex;gap:3px;justify-content:center;margin:0 0 6px}\
    .dd-lock-meter i{flex:0 1 18px;height:5px;border-radius:3px;background:#dcd8cd}\
    .dd-lock-meter i.r{background:#167546}\
    .dd-lock-meter i.here{background:#10110f}\
    .dd-lock-mt{font:600 11px/1.3 Arial,sans-serif;color:#7b7a72;margin:0 0 20px}\
    .dd-lock-btn{display:block;box-sizing:border-box;width:100%;margin:0;border:0;border-radius:999px;padding:15px 18px;background:#10110f;color:#fff;font:800 15px/1.2 Arial,sans-serif;letter-spacing:normal;text-transform:none;cursor:pointer;-webkit-appearance:none;appearance:none}\
    .dd-lock-btn.pro{background:#167546}\
    .dd-lock-btn:disabled{opacity:.7;cursor:default}\
    .dd-lock-link{display:block;box-sizing:border-box;width:100%;margin:0;border:0;background:transparent;color:#167546;font:700 12.5px/1.35 Arial,sans-serif;letter-spacing:normal;text-transform:none;padding:13px 8px 0;cursor:pointer;text-decoration:underline;text-underline-offset:3px;-webkit-appearance:none;appearance:none}\
    .dd-lock-link.quiet{color:#7b7a72;font-weight:600}\
    @media (prefers-reduced-motion:reduce){.dd-lock-card{animation:none}}\
  ';
  document.head.appendChild(style);

  var toast=document.createElement('div');
  toast.className='dd-free-toast';
  toast.setAttribute('role','status');
  document.body.appendChild(toast);
  var toastTimer=null;
  function showToast(text){
    toast.textContent=text;
    toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer=setTimeout(function(){toast.classList.remove('show');},4200);
  }

  /* Index of the first page this reader may NOT see. */
  function lockedFrom(){
    return subscriptionActive||unlocked?pages.length:1;
  }

  function hasFullAccess(){return subscriptionActive;}

  /* ---------- The lock card: why this page is locked, and what to do ---------- */

  function lockState(){
    if(subscriptionActive||unlocked)return 'opening'; // page reloads with every page
    if(!statusReady)return 'checking';
    if(guest)return 'guest';
    if(claiming)return 'opening';
    if(freeAvailable)return 'available';
    return 'used';
  }
  function lockReason(state){
    return state==='guest'?'guest':'free-read-used';
  }

  /* {h, p, primary:[label, action, cls], links:[[label, action, cls]]} */
  function lockCopy(state){
    var total=pages.length;
    var otherTitle=freeSlug&&freeSlug!==slug?titles[freeSlug]||'':'';
    var proLabel='Go Pro: read every page';
    var membership=inFrame?[['Already Pro? Check my membership','membership','quiet']]:[];
    if(state==='checking'||state==='opening'){
      return {h:state==='opening'?'Opening this page…':'Checking your access…',p:'',primary:null,links:[]};
    }
    if(state==='guest'){
      return {
        h:'Create a free account to keep reading.',
        p:'You’re reading as a guest, so only the first page is open. With a free account you can read one full Rabbit Hole every day.',
        primary:['Create a free account','signup',''],
        links:[['Already have an account? Log in','login','']]
      };
    }
    if(state==='available'){
      return {
        h:'Read this one free today.',
        p:'You get one free Rabbit Hole a day, all '+total+' pages. Use it here, or go Pro to read everything.',
        primary:['Use today’s free read','claim',''],
        links:[['Go Pro: read every page','pro','']]
      };
    }
    /* used: today's free read went on another Rabbit Hole */
    return {
      h:'You’ve used today’s free read.',
      p:(otherTitle?'Today’s free read went on <b>'+esc(otherTitle)+'</b>.':'Today’s free read went on another Rabbit Hole.')
        +' On the others you can read the first page. A new free read unlocks tomorrow, or go Pro to read this one now.',
      primary:[proLabel,'pro','pro'],
      links:(otherTitle&&inFrame?[['Keep reading '+otherTitle,'open-free','']]:[]).concat(membership)
    };
  }

  function lockCards(){
    return Array.prototype.slice.call(deck.querySelectorAll('.dd-lock-card'));
  }

  function paintLocks(){
    var cards=lockCards();
    if(!cards.length)return;
    var state=lockState();
    var copy=lockCopy(state);
    var total=pages.length;
    var readable=state==='guest'?1:Math.min(lockedFrom(),sentPages);
    cards.forEach(function(card){
      var index=pages.indexOf(card.closest('section'));
      var body=card.querySelector('.dd-lock-body');
      if(!body)return;
      var meter='';
      if(copy.primary){
        var dots='';
        for(var i=0;i<total;i++)dots+='<i class="'+(i===index?'here':i<readable?'r':'')+'"></i>';
        meter='<div class="dd-lock-meter" aria-hidden="true">'+dots+'</div>'
          +'<div class="dd-lock-mt">'+(readable===1?'Page 1 is':'Pages 1–'+readable+' are')+' open to you · '+(total-readable)+' locked</div>';
      }
      body.innerHTML='<div class="dd-lock-k">Page '+(index+1)+' of '+total+' · Locked</div>'
        +'<div class="dd-lock-h">'+esc(copy.h)+'</div>'
        +(copy.p?'<p class="dd-lock-p">'+copy.p+'</p>':'')
        +meter
        +(copy.primary?'<button type="button" class="dd-lock-btn '+copy.primary[2]+'" data-act="'+copy.primary[1]+'">'+esc(copy.primary[0])+'</button>':'')
        +copy.links.map(function(link){
          return '<button type="button" class="dd-lock-link '+link[2]+'" data-act="'+link[1]+'">'+esc(link[0])+'</button>';
        }).join('');
    });
    layoutLocks();
  }

  /* On laptops the .page reports stack every page in one long scroll: show
     one lock card there, not one per locked page. (Paged and snapping decks
     show one page at a time, so every locked page keeps its card.) */
  function layoutLocks(){
    var stacked=deck.scrollHeight<=deck.clientHeight+1&&deck.scrollWidth<=deck.clientWidth+1;
    var first=true;
    pages.forEach(function(page){
      if(!page.classList.contains('dd-locked'))return;
      page.classList.toggle('dd-locked-extra',stacked&&!first);
      first=false;
    });
  }

  function startCheckout(button){
    var originalText=button?button.textContent:'';
    if(button){button.disabled=true;button.textContent='Opening secure checkout…';}
    fetch('/api/billing/checkout',{
      method:'POST',credentials:'same-origin',
      headers:{Accept:'application/json','Content-Type':'application/json'}
    }).then(function(response){
      return response.json().catch(function(){return {};}).then(function(data){return {response:response,data:data};});
    }).then(function(result){
      if(result.response.status===401){window.top.location.assign('/login?returnTo='+encodeURIComponent('/subscribe'));return;}
      if(!result.response.ok)throw new Error(result.data.error||'Could not open checkout.');
      if(!result.data.url)throw new Error('Stripe did not return a checkout page.');
      window.top.location.assign(result.data.url);
    }).catch(function(){
      if(button){button.disabled=false;button.textContent=originalText;}
      window.top.location.assign(paymentPath());
    });
  }

  function lockAction(action,button){
    if(action==='claim'){attemptedBeyondPreview=true;claimFreeRead();return;}
    if(inFrame&&parentManaged){
      window.parent.postMessage({type:'dd:lock-action',action:action,slug:slug,freeSlug:freeSlug,reason:lockReason(lockState())},window.location.origin);
      if(action==='pro'&&button){
        var originalText=button.textContent;
        button.disabled=true;button.textContent='Opening secure checkout…';
        setTimeout(function(){button.disabled=false;button.textContent=originalText;},8000);
      }
      return;
    }
    if(action==='signup'){window.top.location.assign('/onboarding');return;}
    if(action==='login'){window.top.location.assign('/login?returnTo='+encodeURIComponent(window.location.pathname));return;}
    if(action==='pro'){startCheckout(button);return;}
  }

  lockCards().forEach(function(card){
    /* Stop the report's own "tap the page to turn it" handler on the deck. */
    card.addEventListener('click',function(event){
      event.stopPropagation();
      var button=event.target.closest?event.target.closest('[data-act]'):null;
      if(button&&!button.disabled)lockAction(button.getAttribute('data-act'),button);
    });
  });

  /* ---------- Scrolling and paging ---------- */

  function deckScrollsSideways(){return deck.scrollWidth>deck.clientWidth+1;}
  function deckScrollsDown(){return deck.scrollHeight>deck.clientHeight+1;}

  function scrollToPage(index){
    var target=pages[index];
    if(!target||target===pages[0]){
      try{deck.scrollTo({top:0,left:0,behavior:'auto'});}catch(error){deck.scrollTop=0;deck.scrollLeft=0;}
      try{window.scrollTo({top:0,behavior:'auto'});}catch(error){}
      return;
    }
    var rect=target.getBoundingClientRect(),deckRect=deck.getBoundingClientRect();
    if(deckScrollsSideways()){
      var left=deck.scrollLeft+rect.left-deckRect.left;
      try{deck.scrollTo({left:left,behavior:'auto'});}catch(error){deck.scrollLeft=left;}
    }else if(deckScrollsDown()){
      var top=deck.scrollTop+rect.top-deckRect.top;
      try{deck.scrollTo({top:top,behavior:'auto'});}catch(error){deck.scrollTop=top;}
    }else{
      try{window.scrollTo({top:(window.pageYOffset||0)+rect.top,behavior:'auto'});}catch(error){}
    }
  }

  function lockedPageIsVisible(){
    var lockedPage=pages[lockedFrom()];
    var rect=lockedPage&&lockedPage.getBoundingClientRect?lockedPage.getBoundingClientRect():null;
    if(!rect)return false;
    var viewportHeight=window.innerHeight||document.documentElement.clientHeight||1;
    var viewportWidth=window.innerWidth||document.documentElement.clientWidth||1;
    var visibleHeight=Math.max(0,Math.min(rect.bottom,viewportHeight)-Math.max(rect.top,0));
    var visibleWidth=Math.max(0,Math.min(rect.right,viewportWidth)-Math.max(rect.left,0));
    return visibleHeight>=Math.min(rect.height||viewportHeight,viewportHeight)*0.2
      &&visibleWidth>=Math.min(rect.width||viewportWidth,viewportWidth)*0.2&&visibleWidth>0;
  }

  /* The reader reached a locked page: the card on it says why. Tell the app
     once, for its numbers. */
  function noteLockSeen(){
    if(lockSeenSent||hasFullAccess())return;
    lockSeenSent=true;
    if(inFrame)window.parent.postMessage({type:'dd:paywall-seen',reason:lockReason(lockState()),slug:slug,freeSlug:freeSlug},window.location.origin);
  }

  function applyAccess(data){
    if(!data)return;
    subscriptionActive=subscriptionActive||Boolean(data.pro);
    unlocked=Boolean(data.freeRead);
    freeAvailable=Boolean(data.freeAvailable);
    freeSlug=data.freeSlug||null;
  }

  /* Spend today's free read on this rabbit hole. */
  function claimFreeRead(){
    if(claiming)return;
    claiming=true;
    paintLocks();
    fetch('/api/rabbit-holes/unlock',{
      method:'POST',credentials:'same-origin',cache:'no-store',
      headers:{Accept:'application/json','Content-Type':'application/json'},
      body:JSON.stringify({slug:slug,date:localDateKey()})
    }).then(function(response){
      if(response.status===401)guest=true;
      return response.ok?response.json():null;
    }).then(function(data){
      if(!data){freeAvailable=false;return;}
      applyAccess(data);
      var toastText=unlocked&&data.claimed&&!subscriptionActive
        ?'Today’s free read: all '+pages.length+' pages are yours. Your next one unlocks tomorrow.':'';
      if(toastText&&inFrame)window.parent.postMessage({type:'dd:free-read-claimed',slug:slug},window.location.origin);
      if(reloadForMorePages(1,toastText))return 'reloading';
      if(toastText)showToast(toastText);
    }).catch(function(){
      freeAvailable=false;
    }).then(function(result){
      if(result==='reloading')return;
      claiming=false;
      paintLocks();
      gate();
    });
  }

  /* The server sent fewer pages than this reader may now see (they just
     claimed the free read, or turned out to be Pro): reload so it sends them,
     then land back on `page`. Guarded so a mismatch can't loop. */
  function reloadForMorePages(page,toastText){
    if(!served||lockedFrom()<=sentPages)return false;
    try{
      var last=JSON.parse(sessionStorage.getItem(RESUME_KEY)||'null');
      if(last&&last.slug===slug&&Date.now()-last.at<15000)return false;
      sessionStorage.setItem(RESUME_KEY,JSON.stringify({slug:slug,page:page,toast:toastText||'',at:Date.now()}));
    }catch(error){return false;}
    window.location.replace(window.location.pathname+'?d='+encodeURIComponent(localDateKey()));
    return true;
  }

  /* After such a reload: jump back to where the reader was. */
  function resumeAfterReload(){
    var resume=null;
    try{resume=JSON.parse(sessionStorage.getItem(RESUME_KEY)||'null');}catch(error){}
    if(!resume||resume.slug!==slug||Date.now()-resume.at>15000)return;
    var page=Math.min(resume.page||0,Math.max(0,lockedFrom()-1));
    if(page>0){attemptedBeyondPreview=true;setTimeout(function(){scrollToPage(page);},60);}
    if(resume.toast)showToast(resume.toast);
  }

  /* Called whenever the reader is (trying to get) past what they may read:
     page 1. */
  function gate(){
    if(!statusReady||hasFullAccess()||claiming)return;
    if(!attemptedBeyondPreview||!lockedPageIsVisible())return;
    if(!guest&&!unlocked&&freeAvailable){claimFreeRead();return;}
    noteLockSeen();
  }

  function attemptToContinue(){
    attemptedBeyondPreview=true;
    setTimeout(checkScrollPosition,0);
  }

  deck.addEventListener('wheel',function(event){
    if(event.deltaY>0||event.deltaX>0)attemptToContinue();
  },{passive:true});

  deck.addEventListener('touchstart',function(event){
    var touch=event.touches&&event.touches[0];
    touchStartX=touch?touch.clientX:null;
    touchStartY=touch?touch.clientY:null;
  },{passive:true});
  deck.addEventListener('touchmove',function(event){
    var touch=event.touches&&event.touches[0];
    if(!touch||touchStartY===null)return;
    if(touchStartY-touch.clientY>12||touchStartX-touch.clientX>12)attemptToContinue();
  },{passive:true});

  document.addEventListener('keydown',function(event){
    if(event.metaKey||event.ctrlKey||event.altKey)return;
    if(['ArrowDown','ArrowRight','PageDown',' ','End'].indexOf(event.key)!==-1)attemptToContinue();
  },true);

  document.addEventListener('click',function(event){
    var target=event.target&&event.target.closest?event.target.closest('#swipeCue,[data-next],#next,[data-go]'):null;
    if(target)attemptToContinue();
  },true);

  function checkScrollPosition(){
    if(hasFullAccess())return;
    if(lockedPageIsVisible()){
      attemptedBeyondPreview=true;
      gate();
    }
  }
  deck.addEventListener('scroll',checkScrollPosition,{passive:true});
  window.addEventListener('scroll',checkScrollPosition,{passive:true});
  window.addEventListener('resize',layoutLocks);

  function currentPageIndex(){
    var best=0,bestDistance=Infinity;
    pages.forEach(function(page,index){
      var rect=page.getBoundingClientRect();
      var distance=Math.abs(rect.top)+Math.abs(rect.left);
      if(distance<bestDistance){best=index;bestDistance=distance;}
    });
    return best;
  }

  paintLocks();

  if(served){
    /* The server already told us who this reader is. */
    applyAccess(served);
    guest=Boolean(served.guest);
    statusReady=true;
    paintLocks();
    resumeAfterReload();
    gate();
  }else{
    fetch('/api/rabbit-holes/access?slug='+encodeURIComponent(slug)+'&date='+encodeURIComponent(localDateKey()),{credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json'}})
      .then(function(response){
        if(response.status===401){guest=true;return null;}
        return response.ok?response.json():null;
      })
      .then(function(data){
        if(data)applyAccess(data);
        else if(!guest){freeAvailable=true;} // unknown: let the unlock call decide
      })
      .catch(function(){freeAvailable=true;})
      .then(function(){statusReady=true;paintLocks();gate();});
  }

  window.addEventListener('message',function(event){
    if(event.origin!==window.location.origin||!event.data)return;
    if(event.data.type==='dd:membership'){
      parentManaged=Boolean(event.data.parentManaged);
      if(event.data.guest)guest=true;
      if(event.data.titles&&typeof event.data.titles==='object')titles=event.data.titles;
      if(event.data.subscriptionActive){
        subscriptionActive=true;toast.classList.remove('show');
        paintLocks();
        reloadForMorePages(currentPageIndex(),'');
      }else{
        paintLocks();
        gate();
      }
    }
    if(event.data.type==='dd:return-preview'){
      attemptedBeyondPreview=false;
    }
  });
  if(inFrame)window.parent.postMessage({type:'dd:reader-ready'},window.location.origin);

  var observer=new IntersectionObserver(function(entries){
    entries.forEach(function(entry){
      if(!entry.isIntersecting||entry.intersectionRatio<0.2)return;
      var index=pages.indexOf(entry.target);
      var limit=lockedFrom();
      if(index>=limit){attemptedBeyondPreview=true;gate();}
      else if(index>=0&&(index<limit-1||index===0)){attemptedBeyondPreview=false;}
    });
  },{root:deckScrollsDown()||deckScrollsSideways()?deck:null,threshold:[0.2,0.55]});

  pages.forEach(function(page){observer.observe(page);});
})();
