import * as THREE from 'three';
import { VRButton } from 'three/addons/webxr/VRButton.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { FEEL } from './config';
import { MOMENTUM, airSpeedStep, groundSpeedStep, normalLandingSpeed, skillGain, slideEntrySpeed, speedStage, SPEED_STAGES, type RampSurface } from './game/Momentum';
import { formatCareerDistance, getDailySeed, loadCareer, recordLegacyRun, updateCareer, type CareerProfile } from './career';
import { generateIndustrialExpedition, type IndustrialExpedition, type IndustrialRoom, type IndustrialShard } from './expedition';
import { ECHO_MAX_SAMPLES, ECHO_SAMPLE_INTERVAL, loadEcho, sampleEcho, saveEcho, type EchoRecording, type EchoSample } from './echo';
import { getTrialMedal, loadTrialBest, loadTrialSplits, saveTrialSplits, saveTrialTime, TRIAL_CHECKPOINTS, TRIAL_FINISH_Z } from './trials';
import { applyPad, bodyHits, jumpRoom, moveWithCollision, padUnder, standBlocked, type MoveResult, type MoverState, type SpeedPad } from './game/MoveCollide';
import { disposeRaceRun, raceBar, raceHud, raceSection, skipToArena, startRaceRun, updateRaceRun, type ArenaKind, type RaceBarState, type RaceRun } from './game/race/RaceRun';
import { PULSE, type ArenaHost } from './game/arena/ArenaFight';
import type { RevealView } from './game/arena/Reveal';
import { cleanCode, Online } from './game/net/Online';
import { RIVAL_LEVELS, RIVAL_LEVELS_DOWN } from './game/arena/ArenaBot';
import { ARENA_DASH, arenaDashVelocity } from './game/arena/ArenaLayout';
import { BOT_DIFFICULTIES, type BotDifficulty } from './game/race/RaceBot';
import { disposeGauntletRun, gauntletDashFx, gauntletPerfectFx, gauntletHud, gauntletSectionIndex, startGauntletRun, updateGauntletRun, type GauntletAbilityState, type GauntletHost, type GauntletHudText, type GauntletResult, type GauntletRun } from './game/duel/GauntletRun';
import './style.css';

let career: CareerProfile = loadCareer();
type DailyRecord={bestTime:number;bestData:number;clears:number};
const dailyRecordsKey='flowstate-daily-records-v1';
let dailyRecords:Record<string,DailyRecord>={};
try{dailyRecords={...JSON.parse(localStorage.getItem(dailyRecordsKey)||'{}')};}catch{dailyRecords={};}
type ExpeditionRecord={bestTime:number;bestScore:number;clears:number};
const expeditionRecordKey='flowstate-expedition-record-v1';
let expeditionRecord:ExpeditionRecord={bestTime:0,bestScore:0,clears:0};
try{expeditionRecord={...expeditionRecord,...JSON.parse(localStorage.getItem(expeditionRecordKey)||'{}')};}catch{expeditionRecord={bestTime:0,bestScore:0,clears:0};}
type ShardPickup = { root: THREE.Group; shard: IndustrialShard; baseY: number };
type RoomObjectivePickup = { root: THREE.Group; roomIndex: number; baseY: number; unlocked: boolean; collected: boolean };
type SecretCachePickup = { root: THREE.Group; roomIndex: number; value: number; collected: boolean };
type ExpeditionDoor = { roomIndex: number; left: THREE.Mesh; right: THREE.Mesh; leftCollider: THREE.Box3; rightCollider: THREE.Box3; progress: number; open: boolean };
let roomObjectivePickups: RoomObjectivePickup[] = [];
let secretCachePickups: SecretCachePickup[] = [];
let expeditionDoors: ExpeditionDoor[] = [];
let fallStartY = 1.7;
let expeditionLayout: IndustrialExpedition | null = null;
let shardPickups: ShardPickup[] = [];
let pendingExpeditionSpawns: { kind: Kind; position: THREE.Vector3; roomIndex: number }[] = [];
let expeditionSpawnCooldown = 0;
let expeditionUnbanked = 0;
let expeditionRoom = 0;
let activatedRooms = new Set<number>();
let lastRunWasExpedition = false;
let lastRunWasDailyExpedition = false;
let lastRunWasTrial = false;
let trialTime=0,trialCheckpoint=0,trialBestTime=loadTrialBest(),trialStarted=false;
let trialSplits:number[]=[],trialBestSplits:number[]=loadTrialSplits(),trialHudLast=0;
const trialPreviousPosition=new THREE.Vector3();
let trialCourse:THREE.Group|null=null;
let gauntletRun=false;
let gauntlet:GauntletRun|null=null;
let resumeMode: Mode = 'playing';
let extractionPromptCooldown = 0;
let extracting = false;
let extractionProgress = 0;
let extractionIntroRemaining = 0;
let objectiveRefreshTimer = 0;
let previousEcho: EchoRecording | null = loadEcho();
let currentExpeditionSeed = '';
let echoSamples: EchoSample[] = [];
let echoElapsed = 0, echoSampleAccumulator = 0, echoPlayTime = 0;
let echoGhost: THREE.Group | null = null, echoRelayGroup: THREE.Group | null = null;
let echoRelayActivated = false;
const echoRelayPosition = new THREE.Vector3(0, 1.7, -48);
const collisionProbe = new THREE.Vector3();
const lastSafePosition = new THREE.Vector3(0, 1.7, 8);
let impactBufferReady = true;
let secretCacheFound = false;

type Mode='menu'|'modes'|'playing'|'expedition'|'extracted'|'paused'|'dead'|'training'|'trial'|'trial-result'|'settings'|'stats'|'upgrade'|'archive'|'research'|'howto-offer'|'online';
type Kind='RUNNER'|'SNIPER'|'TANK'|'DRONE'|'INTERCEPTOR'|'ANCHOR';
type Weapon='ARC'|'BREACH'|'RAIL';
type Enemy={root:THREE.Group;core:THREE.Mesh;hitProxy:THREE.Mesh;healthBar:THREE.Group;healthFill:THREE.Mesh;kind:Kind;roomIndex:number;hp:number;max:number;speed:number;cool:number;windup:number;alive:boolean;boss:boolean};
type EnemyProjectile={mesh:THREE.Mesh;velocity:THREE.Vector3;damage:number;life:number};
type Pickup={root:THREE.Group;life:number;phase:number};
type LaunchPad={x:number;z:number;cooldown:number};
type Explosive={root:THREE.Group;body:THREE.Mesh;alive:boolean};
type KineticBarrier={mesh:THREE.Mesh;collider:THREE.Box3;active:boolean};
type Save={runs:number;highestStage:number;highestScore:number;kills:number;distance:number;longestCombo:number;highestSpeed:number;bossesDefeated:number};
const $=(s:string)=>document.querySelector<HTMLElement>(s)!;
const clamp=(v:number,a:number,b:number)=>Math.max(a,Math.min(b,v));
const saveKey='flowstate-career-v1';
const baseSave:Save={runs:0,highestStage:0,highestScore:0,kills:0,distance:0,longestCombo:0,highestSpeed:0,bossesDefeated:0};
let save:Save;try{save={...baseSave,...JSON.parse(localStorage.getItem(saveKey)||'{}')};}catch{save={...baseSave};}
const persist=()=>localStorage.setItem(saveKey,JSON.stringify(save));
const app=$('#app');
app.innerHTML=String.raw`<canvas id="game"></canvas><div class="shell">
<section id="menu" class="screen">
<div class="hub-topline"><span class="brand-mark">F/</span><span>FLOWSTATE <i>PERFORMANCE SYSTEMS</i></span><span class="hub-status"><b></b> SYSTEM ONLINE</span></div>
<div class="hub-layout"><div class="hub-hero">
<div class="eyebrow"><span class="eyebrow-line"></span> THE NEXT GENERATION OF MOVEMENT</div>
<div class="brand">FLOW<span>STATE</span><sup>®</sup></div><div class="tagline">FIND YOUR LINE. OWN THE MOMENT.</div>
<p class="hero-copy">A high-velocity playground built around precision, momentum, and mastery. Every run is a new chance to find a faster line.</p>
<div class="hero-metrics"><div><b>01</b><span>MOVE WITH INTENT</span></div><div><b>∞</b><span>ROOM TO IMPROVE</span></div><div><b>VR</b><span>BUILT FOR IMMERSION</span></div></div>
<div class="control-guide"><b>QUICK CONTROLS</b><span><kbd>W A S D</kbd> Move</span><span><kbd>SPACE</kbd> Jump</span><span><kbd>SHIFT</kbd> Sprint on/off</span><span><kbd>E / RMB</kbd> Slide</span><span><kbd>C</kbd> Air dash</span><span><kbd>MOUSE</kbd> Look</span><span><kbd>CLICK</kbd> Action</span><span><kbd>ESC</kbd> Pause</span><b>QUEST 3S</b><span><kbd>LEFT STICK</kbd> Move</span><span><kbd>RIGHT STICK</kbd> Turn</span><span><kbd>TRIGGERS</kbd> Interact</span><span><kbd>L-STICK CLICK</kbd> Sprint on/off</span><span><kbd>A</kbd> Slide</span><span><kbd>R-GRIP</kbd> Air dash</span><span><kbd>LEFT GRIP</kbd> Pause</span></div>
</div><div class="hub-console"><div class="console-heading"><div><span class="console-kicker">DRIVER / 001</span><h2>READY WHEN<br/>YOU ARE<span>.</span></h2></div><div class="console-orbit"><span></span><i></i></div></div>
<div class="menu"><button data-action="showdown" class="primary"><span class="button-index">01</span><span class="button-copy">SHOWDOWN<small>Race to the arena, then stand on your star to win</small></span><span class="button-meta">PLAY</span><span class="button-arrow">↗</span></button><button data-action="online"><span class="button-index">01+</span><span class="button-copy">PLAY A FRIEND<small>Showdown against someone you invite</small></span><span class="button-meta">ONLINE</span><span class="button-arrow">↗</span></button><button data-action="howto"><span class="button-index">01A</span><span class="button-copy">HOW TO PLAY<small>The fight in three steps · under a minute</small></span><span class="button-meta">LEARN</span><span class="button-arrow">↗</span></button><button data-action="arena-practice"><span class="button-index">01B</span><span class="button-copy">ARENA PRACTICE<small>Skip the race · straight to the fight</small></span><span class="button-meta">FIGHT</span><span class="button-arrow">↗</span></button><button data-action="arena-dummy"><span class="button-index">01C</span><span class="button-copy">TRAINING DUMMY<small>Arena practice · a dummy that stands still · learn pulse, dash hit, tackle</small></span><span class="button-meta">TRAIN</span><span class="button-arrow">↗</span></button>
<div class="showdown-difficulty" role="group" aria-label="Rival difficulty"><span>RIVAL</span><button data-difficulty="easy">EASY</button><button data-difficulty="normal">NORMAL</button><button data-difficulty="hard">HARD</button></div>
<button data-action="gauntlet"><span class="button-index">02</span><span class="button-copy">THE GAUNTLET<small>Solo movement course · 5 sections</small></span><span class="button-arrow">↗</span></button>
<button data-action="training"><span class="button-index">03</span><span class="button-copy">DRIVER TRAINING<small>Practice the movement system</small></span><span class="button-arrow">↗</span></button>
<button data-action="trial"><span class="button-index">04</span><span class="button-copy">TIME ATTACK<small>Race your personal best</small></span><span class="button-meta">${trialBestTime?trialBestTime.toFixed(1)+'s':'NEW'}</span><span class="button-arrow">↗</span></button>
<button data-action="modes"><span class="button-index">05</span><span class="button-copy">MORE MODES<small>Expedition · combat · research</small></span><span class="button-arrow">↗</span></button></div>
<div class="console-footer"><button data-action="archive">CAREER <span>↗</span></button><button data-action="settings">SETTINGS <span>↗</span></button></div>
<div class="console-note"><span class="pulse-dot"></span> LOCAL PROFILE ACTIVE <span class="note-divider">/</span> PROGRESS SAVED ON THIS DEVICE</div></div></div>
<div class="hub-bottomline"><span>FLOWSTATE / 001</span><span>DESKTOP + QUEST BROWSER</span><span>POWERED BY MOMENTUM <b>●</b></span></div></section>
<section id="hud" class="hud"><div id="speed-vignette" class="speed-vignette"></div><div id="heat-vignette" class="heat-vignette"></div><div id="race-hud" class="race-hud hidden"><b id="race-place">1ST</b><div class="race-track"><i id="race-rival"></i><i id="race-you"></i></div><span id="race-meta"></span></div><div id="race-count" class="race-count hidden"></div><div id="race-goal" class="race-goal hidden"></div><div id="arena-prompt" class="arena-prompt hidden"></div><div id="arena-pulse" class="arena-dash arena-pulse hidden"><i></i><kbd>Q</kbd><b>PULSE</b><span>READY</span></div><div id="arena-dash" class="arena-dash hidden"><i></i><kbd>C</kbd><b>DASH</b><span>READY</span></div><div id="arena-gear" class="arena-dash arena-gear hidden"><i></i><kbd>F</kbd><b>GEAR</b><span>READY</span></div><div id="setup-panel" class="setup-panel hidden"></div><div id="reveal" class="reveal-cap hidden"><b></b><span></span></div><div id="fight-panel" class="fight-panel hidden"><b id="fight-line"></b><div class="fight-row"><div id="fight-bar" class="fight-bar"><i id="fight-fill"></i></div><span id="fight-arrow">▲</span><em id="fight-distance"></em></div><div id="fight-rival" class="fight-rival"><b>RIVAL</b><div class="fight-bar"><i id="fight-rival-fill"></i></div></div></div><div id="fight-alarm" class="fight-alarm hidden"></div><div id="arena-card" class="arena-card hidden"><b>KNOCK THE DUMMY OFF THE ARENA</b><div><kbd>Q</kbd><kbd>LEFT CLICK</kbd><span>KINETIC PULSE<small>short cone in front of you · near an edge it knocks them off</small></span></div><div><kbd>C</kbd><span>DASH · READY EVERY 0.35 S<small>on the ground into them = TACKLE (the biggest launch) · in the air = dash hit</small></span></div><div><kbd>E</kbd><kbd>RIGHT CLICK</kbd><span>SLIDE-TACKLE<small>slide into them at speed · same big launch, a miss keeps sliding</small></span></div><div><kbd>F</kbd><kbd>1-4</kbd><span>GEAR<small>F uses it · 1 bounce pad, 2 wall, 3 glitch field, 4 echo</small></span></div><p>Hit? Dash and double jump lock for 0.75 s (orange icon).</p></div><div id="perfect-flash" class="perfect-flash"></div><div class="hud-top"><div><div class="hud-label">SECTOR / STAGE</div><div id="stage" class="hud-value">01</div></div><div style="text-align:center"><div class="hud-label">FLOW SCORE</div><div id="score" class="hud-value">000000</div><div id="combo" class="combo">FLOW x1.0</div></div><div style="text-align:right"><div class="hud-label">VELOCITY</div><div id="speed" class="speed">0</div><div class="hud-label">M / SEC</div><div class="speed-meter"><b id="speed-stage" class="speed-stage">RUN</b><div class="speed-bar"><i id="speed-fill"></i></div><small id="sprint-state" class="sprint-state">SPRINT OFF · SHIFT</small></div></div></div><div class="crosshair" id="crosshair"></div><div id="notice" class="notice"></div><div id="extract-tracker" class="extract-tracker hidden"><div class="extract-kicker">PRIMARY OBJECTIVE</div><div class="extract-main"><span id="extract-arrow">▲</span><b id="extract-distance">-- M</b></div><div id="extract-instruction">FOLLOW THE ARROW TO THE CYAN BEACON</div><div id="extract-tutorial" class="extract-tutorial hidden">Climb each room's parkour route. Secure its cyan core to open the bulkhead. Secure the vault core, then extract.</div><div class="extract-meter"><i id="extract-progress"></i></div></div><div id="echo-gap" class="echo-gap hidden"></div><div class="objective"><b id="objective-title">SECTOR OBJECTIVE</b><span id="objective-copy">Eliminate all hostiles</span></div><div class="inrun-controls"><b>CONTROLS</b><span>WASD move · Mouse aim · Click shoot · 1/2/3 weapons</span><span>Space jump · Shift sprint on/off · E / right click slide · C air dash · R reload</span><span>E hold at beacon to extract · Esc pause</span></div><div id="bossbar" class="bossbar hidden"><span id="bossname">HOSTILE</span><div><i id="bossfill"></i></div></div><div class="hud-bottom"><div><div class="health" id="health">100 <small>/ 100 HP</small></div><div class="hud-label" id="ability">SECURE THE ROOM CORE</div></div><div class="weapon"><span id="weapon">ARC PISTOL</span><small id="ammo">12 / 72 · R RELOAD</small></div></div></section>
<section id="howto-offer" class="screen hidden"><div class="panel"><div class="eyebrow">FIRST FIGHT</div><h2>LEARN IT IN A MINUTE?</h2><p>Three quick steps: fill your star, bluff, knock the rival off.</p><div class="menu"><button class="primary" data-action="offer-howto">HOW TO PLAY <span>→</span></button><button data-action="offer-skip">SKIP, JUST PLAY</button></div></div></section><section id="online" class="screen hidden"><div class="panel"><div class="eyebrow">ONLINE 1V1</div><h2 id="online-title">PLAY A FRIEND.</h2><p id="online-text"></p><div id="online-code" class="online-code hidden"></div><form id="online-join" class="online-join"><input id="online-input" aria-label="Invite code" placeholder="CODE" maxlength="5" autocomplete="off" autocapitalize="characters" spellcheck="false"/><button type="submit">JOIN</button></form><div class="menu"><button class="primary hidden" data-action="online-ready">PLAY <span>→</span></button><button class="primary" data-action="online-host">INVITE A FRIEND <span>→</span></button><button class="primary hidden" data-action="online-copy">COPY INVITE LINK</button><button class="hidden" data-action="online-bot">PLAY A BOT WHILE YOU WAIT</button><button data-action="online-back">BACK</button></div></div></section><section id="trial-result" class="screen hidden"><div class="panel"><div class="eyebrow" id="trial-eyebrow">MOVEMENT TRIAL // ROUTE COMPLETE</div><h2 id="trial-medal">UNRANKED.</h2><p id="trial-result-copy">Course completed.</p><div class="statgrid"><div class="stat"><small id="trial-time-label">YOUR TIME</small><b id="trial-time">0.0s</b></div><div class="stat"><small id="trial-best-label">PERSONAL BEST</small><b id="trial-best">—</b></div><div class="stat"><small id="trial-cp-label">CHECKPOINTS</small><b id="trial-cp">3 / 3</b></div><div class="stat"><small>ROUTE</small><b id="trial-route">INDUSTRIAL</b></div></div><div id="trial-splits" class="trial-splits"></div><div class="menu"><button class="primary" data-action="retry-trial">RUN IT AGAIN <span>↻</span></button><button data-action="menu">RETURN TO HUB</button></div></div></section><section id="extracted" class="screen hidden"><div class="panel"><div class="eyebrow">SIGNAL SECURED // EXPEDITION COMPLETE</div><h2>DATA RECOVERED.</h2><p id="extract-summary">Extraction successful.</p><div class="statgrid"><div class="stat"><small>RECOVERED DATA</small><b id="extract-shards">0</b></div><div class="stat"><small>ROOMS REACHED</small><b id="extract-rooms">0 / 4</b></div><div class="stat"><small>ELIMINATIONS</small><b id="extract-kills">0</b></div><div class="stat"><small>EXPEDITION SCORE</small><b id="extract-score">0</b></div><div class="stat"><small>RUN TIME</small><b id="extract-time">0.0s</b></div><div class="stat"><small>BEST TIME</small><b id="extract-best">—</b></div></div><div class="menu"><button class="primary" data-action="next-expedition">DEPLOY AGAIN <span>→</span></button><button data-action="menu">RETURN TO HUB</button></div></div></section><section id="archive" class="screen hidden"><div class="panel"><div class="eyebrow">PERSISTENT PILOT RECORD // LOCAL ARCHIVE</div><h2>THE ARCHIVE.</h2><p id="archive-summary">Career data is stored on this device.</p><div id="archive-grid" class="statgrid"></div><div class="eyebrow research-heading">SIMULATION MILESTONES</div><div id="archive-achievements" class="achievement-list"></div><div class="menu"><button class="primary" data-action="menu">RETURN TO HUB</button></div></div></section><section id="modes" class="screen hidden"><div class="panel"><div class="eyebrow">LEGACY MODES</div><h2>MORE MODES.</h2><p>Expedition, combat and research are paused while the Daily Run is built. They still work and your progress is kept, but they are not being extended right now.</p><div class="menu"><button data-action="play"><span class="button-index">01</span><span class="button-copy">EXPEDITION<small>Climb the rooms · combat · extraction</small></span><span class="button-arrow">↗</span></button>
<button data-action="daily"><span class="button-index">02</span><span class="button-copy">DAILY EXPEDITION<small>${getDailySeed()} · ${dailyRecords[getDailySeed()]?dailyRecords[getDailySeed()].bestTime.toFixed(1)+'s PB':'Fresh course'}</small></span><span class="button-arrow">↗</span></button>
<button data-action="research"><span class="button-index">03</span><span class="button-copy">SYSTEMS<small>Research modules for expeditions</small></span><span class="button-arrow">↗</span></button>
<button data-action="menu">BACK</button></div></div></section>
<section id="research" class="screen hidden"><div class="panel"><div class="eyebrow">INDUSTRIAL RESEARCH NETWORK</div><h2>RESEARCH.</h2><p>Spend banked research points on permanent movement, survival, and Echo systems. Modules apply automatically to future expeditions.</p><div class="statgrid"><div class="stat"><small>DATA SHARDS</small><b id="research-shards">0</b></div><div class="stat"><small>RESEARCH POINTS</small><b id="research-points">0</b></div><div class="stat"><small>REGIONS ACCESSIBLE</small><b id="research-regions">1</b></div><div class="stat"><small>MODULES DISCOVERED</small><b id="research-modules">0</b></div></div><div class="eyebrow research-heading">AVAILABLE MODULES</div><div id="research-modules-list" class="research-module-list"></div><div class="menu"><button class="primary" data-action="menu">RETURN TO HUB</button></div></div></section><section id="pause" class="screen hidden"><div class="panel"><div class="eyebrow">SIMULATION SUSPENDED</div><h2>PAUSED.</h2><p>Desktop: WASD move, mouse aim, click fire, Space jump, Shift sprint, 1/2/3 switch weapons, R reload, hold E to extract. Quest: left stick move, right stick snap turn, left trigger jump, right trigger fire, left grip pause. Stand in the beacon to extract. Reload is automatic when empty.</p><div class="menu"><button class="primary" data-action="resume">RESUME RUN</button><button data-action="restart">RESTART RUN</button><button data-action="settings">SETTINGS</button><button data-action="menu">MAIN MENU</button></div></div></section>
<section id="dead" class="screen hidden"><div class="panel"><div class="eyebrow">SIGNAL LOST // RUN TERMINATED</div><h2>FLOW BROKEN.</h2><p id="deathcopy"></p><div class="menu"><button class="primary" data-action="retry">RUN IT BACK</button><button data-action="menu">MAIN MENU</button></div></div></section>
<section id="settings" class="screen hidden"><div class="panel"><div class="eyebrow">SYSTEM CONFIGURATION</div><h2>YOUR RIG.</h2><div class="settings-row"><label for="sens">Mouse sensitivity</label><input id="sens" type="range" min=".3" max="2.5" step=".1" value="1"></div><div class="settings-row"><label for="fov">Field of view</label><input id="fov" type="range" min="75" max="110" step="1" value="94"></div><div class="settings-row"><label for="quality">Graphics quality</label><select id="quality"><option value="high">High</option><option value="medium" selected>Medium</option><option value="low">Low</option></select></div><div class="settings-row"><label for="motion">Reduced motion</label><input id="motion" type="checkbox"></div><div class="menu"><button class="primary" data-action="settings-back">SAVE / BACK</button></div></div></section>
<section id="upgrade" class="screen hidden"><div class="panel"><div class="eyebrow">SECTOR CLEAR // SYSTEM MODIFICATION</div><h2>CHOOSE YOUR EDGE.</h2><p id="upgrade-summary">Choose one permanent run upgrade. Mods stack between sectors and reset when you start a new run.</p><div class="menu"><button class="primary" data-action="upgrade-damage">HOT LOAD <span>+12% WEAPON DAMAGE</span></button><button data-action="upgrade-fire">QUICK FEED <span>+12% FIRE RATE</span></button><button data-action="upgrade-health">HARDENED FRAME <span>+15 MAX HP</span></button><button data-action="upgrade-ability">CAPACITOR <span>+3 ABILITY REGEN / SEC</span></button></div></div></section><section id="stats" class="screen hidden"><div class="panel"><div class="eyebrow">PILOT TELEMETRY // LOCAL RECORDS</div><h2>CAREER DATA.</h2><div id="statgrid" class="statgrid"></div><div class="menu"><button class="primary" data-action="menu">BACK</button></div></div></section><div id="hint" class="hint hidden">CLICK TO CAPTURE AIM · ESC TO PAUSE</div></div>`;

const canvas=$('#game') as HTMLCanvasElement;
// No WebGL: nothing below can run, so say why instead of leaving a menu whose buttons do nothing.
function noGraphics(){$('#menu').classList.add('hidden');document.querySelector('.shell')!.insertAdjacentHTML('beforeend','<section id="no-graphics" class="screen"><div class="panel"><div class="eyebrow">CANNOT START</div><h2>3D GRAPHICS ARE OFF.</h2><p>Your browser has turned them off, so the game cannot run. Close every browser window and open it again.</p><p>Still here? In the browser settings, open System, turn on graphics acceleration, then relaunch.</p><div class="menu"><button class="primary" type="button">TRY AGAIN</button></div></div></section>');$('#no-graphics button').addEventListener('click',()=>location.reload());}
const renderer=(()=>{try{return new THREE.WebGLRenderer({canvas,antialias:true,powerPreference:'high-performance'});}catch(error){noGraphics();throw error;}})();
renderer.setPixelRatio(Math.min(devicePixelRatio,1.25));renderer.setSize(innerWidth,innerHeight);renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.xr.enabled=true;renderer.xr.setReferenceSpaceType('local-floor');document.body.appendChild(VRButton.createButton(renderer,{optionalFeatures:['local-floor','bounded-floor','hand-tracking','dom-overlay'],domOverlay:{root:document.body}}));renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=1.2;renderer.shadowMap.enabled=false;renderer.shadowMap.type=THREE.PCFSoftShadowMap;
const scene=new THREE.Scene();scene.background=new THREE.Color(0x080d14);scene.fog=new THREE.FogExp2(0x080d14,.0017);
const studioEnvironment=new RoomEnvironment();
const environmentGenerator=new THREE.PMREMGenerator(renderer);
scene.environment=environmentGenerator.fromScene(studioEnvironment,.04).texture;
studioEnvironment.dispose();
environmentGenerator.dispose();
const fillLight=new THREE.HemisphereLight(0xc8e7ff,0x101923,.65);scene.add(fillLight);
const rimLight=new THREE.DirectionalLight(0x9bdcff,.8);rimLight.position.set(-18,22,22);scene.add(rimLight);
const playerRig=new THREE.Group();scene.add(playerRig);const camera=new THREE.PerspectiveCamera(94,innerWidth/innerHeight,.08,260);camera.rotation.order='YXZ';camera.position.set(0,1.7,0);playerRig.add(camera);
const leftController=renderer.xr.getController(0),rightController=renderer.xr.getController(1);playerRig.add(leftController,rightController);
let vrMoveX=0,vrMoveY=0,vrTurnCooldown=0,vrSprint=false;
// Phase 0.5 movement identity: Shift toggles sprint (on by default); E or the right mouse button (Quest: A / right stick)
// holds a slide, only in the movement modes (Training, Time Attack/Gauntlet): E stays hold-to-extract in Expedition.
let rmbHeld=false;
const slideMode=()=>mode==='training'||mode==='trial';
let rampAxisX=false;
// Showdown (Phase 1: The Run): race a bot on the mirrored course. raceRun marks the race inside the trial mode.
let race:RaceRun|null=null,raceRun=false;
// Showdown arena (Phase 2): a queued pulse press (F / left click) and the knockback stun (no steering).
let arenaGearQueued=false,arenaDigit=0,arenaPulseQueued=false,playerStun=0,arenaKind:ArenaKind|''='',afterHowTo:'showdown'|'practice'='showdown',arenaKey=false,dashedInAir=false,playerDashLock=0,dashFromGround=false,airLiftUsed=false,dashFlash=0,dashFlashText='',dashQueue=0;
// Race pads and the shared movement collision (src/game/MoveCollide.ts), used while gauntletRun.
const racePads:SpeedPad[]=[];let lastPadId='',shakeAmp=0;
const moverState:MoverState={grounded:false,coyote:0,sliding:false},moveResult:MoveResult={stepped:false,airStep:false,blocked:false,headOn:false};
const raceBarState:RaceBarState={place:'',you:0,rival:0,count:'',meta:'',cue:'',goal:'',prompt:'',promptHot:false,card:false,sub:'',star:{on:false,line:'',bar:false,fill:0,cue:'',rival:-1},heat:0,alarm:'',setup:{on:false,title:'',sub:'',time:'',cards:[],picked:-1,rival:false},gear:{name:'',cd:0,recharge:1,hot:false},reveal:{line:'',clip:'',final:false}};
// New keys (nothing old is touched): fights started, and whether HOW TO PLAY was offered.
const FIGHTS_KEY='flowstate-showdown-fights-v1',HOWTO_KEY='flowstate-showdown-howto-v1';
let fightsPlayed=(()=>{try{return Number(localStorage.getItem(FIGHTS_KEY))||0;}catch{return 0;}})(),howToOffered=(()=>{try{return !!localStorage.getItem(HOWTO_KEY);}catch{return false;}})();
const SHOWDOWN_DIFFICULTY_KEY='flowstate-showdown-difficulty-v1',RIVAL_LEVEL_KEY='flowstate-showdown-rival-level-v1';
/** How far the arena rival has stepped up (wins) or down (losses), for each difficulty. */
const rivalLevels:Record<string,number>=(()=>{try{const v=JSON.parse(localStorage.getItem(RIVAL_LEVEL_KEY)||'{}');return v&&typeof v==='object'?v:{};}catch{return {};}})();
const rivalLevelNow=()=>Math.max(-RIVAL_LEVELS_DOWN,Math.min(RIVAL_LEVELS,Math.round(Number(rivalLevels[showdownDifficulty])||0)));
let showdownDifficulty:BotDifficulty=(()=>{const d=localStorage.getItem(SHOWDOWN_DIFFICULTY_KEY) as BotDifficulty|null;return d&&BOT_DIFFICULTIES.includes(d)?d:'normal';})();
let sprintOn=true,vrSlide=false,vrSprintPrev=false;
// Perfect landing: time since the last Jump/Slide press, the late-press grace after touchdown, air time.
let pressAge=9,freshPress=false,landGrace=0,landSpeedPre=0,landAwarded=true,airTime=0;
// Ground slope under the player (rise per metre along +z) while standing on a ramp.
let rampGrade=0,speedStageNow=0,shownSpeed=-1,perfectCount=0;
const rampSurfaces:RampSurface[]=[];
const STAGE_FOV=[0,0,1.5,3,5];
const viewModel=new THREE.Group();camera.add(viewModel);viewModel.position.set(.34,-.3,-.62);
leftController.addEventListener('selectstart',()=>{if(renderer.xr.isPresenting&&(mode==='expedition'||mode==='playing'||mode==='training'||mode==='trial')){jumpBuffer=FEEL.jumpBufferTime;freshPress=true;}});
rightController.addEventListener('selectstart',()=>{if(renderer.xr.isPresenting&&(mode==='expedition'||mode==='playing'||mode==='training'||mode==='trial'))shoot();});
rightController.addEventListener('squeezestart',()=>{if(renderer.xr.isPresenting&&mode==='trial'&&gauntletRun)airDash();});
leftController.addEventListener('squeezestart',()=>{if(!renderer.xr.isPresenting)return;if(mode==='expedition'||mode==='playing'||mode==='training'||mode==='trial'){resumeMode=mode;ui('paused');}else if(mode==='paused')ui(resumeMode);});
renderer.xr.addEventListener('sessionstart',()=>{camera.position.set(0,0,0);rightController.add(viewModel);viewModel.position.set(0,-.055,-.16);viewModel.rotation.set(0,0,0);viewModel.scale.setScalar(.82);document.body.classList.add('vr-mode');});
renderer.xr.addEventListener('sessionend',()=>{camera.position.set(0,1.7,0);camera.add(viewModel);viewModel.position.set(.34,-.3,-.62);viewModel.rotation.set(0,0,0);viewModel.scale.setScalar(1);document.body.classList.remove('vr-mode');});
const gunDark=new THREE.MeshStandardMaterial({color:0x18232d,roughness:.38,metalness:.72}),gunEdge=new THREE.MeshStandardMaterial({color:0x60717d,roughness:.32,metalness:.8}),gunAccent=new THREE.MeshStandardMaterial({color:0xff6b35,emissive:0x8b260b,emissiveIntensity:1.2}),gunBlue=new THREE.MeshStandardMaterial({color:0x4e9acb,emissive:0x153b5b,emissiveIntensity:1.1});
const gunBody=new THREE.Mesh(new THREE.BoxGeometry(.22,.17,.52),gunDark);viewModel.add(gunBody);
const gunBarrel=new THREE.Mesh(new THREE.CylinderGeometry(.035,.045,.42,10),gunEdge);gunBarrel.rotation.x=Math.PI/2;gunBarrel.position.set(0,.035,-.42);viewModel.add(gunBarrel);
const gunTop=new THREE.Mesh(new THREE.BoxGeometry(.12,.045,.3),gunAccent);gunTop.position.set(0,.12,-.1);viewModel.add(gunTop);
const gunGrip=new THREE.Mesh(new THREE.BoxGeometry(.12,.24,.14),gunDark);gunGrip.position.set(0,-.16,.12);gunGrip.rotation.x=-.18;viewModel.add(gunGrip);
const gunSide=new THREE.Mesh(new THREE.BoxGeometry(.025,.09,.24),gunBlue);gunSide.position.set(.125,.01,-.08);viewModel.add(gunSide);
const breachBarrels=[-1,1].map(side=>{const m=new THREE.Mesh(new THREE.CylinderGeometry(.032,.04,.55,10),gunEdge);m.rotation.x=Math.PI/2;m.position.set(side*.065,.015,-.48);viewModel.add(m);return m;});
const railCoil=new THREE.Mesh(new THREE.CylinderGeometry(.085,.085,.34,12),gunBlue);railCoil.rotation.x=Math.PI/2;railCoil.position.set(.075,.105,-.28);viewModel.add(railCoil);
const railSight=new THREE.Mesh(new THREE.BoxGeometry(.07,.1,.26),gunAccent);railSight.position.set(-.06,.12,-.26);viewModel.add(railSight);

scene.add(new THREE.HemisphereLight(0xe4f3ff,0x596879,1.0));const sun=new THREE.DirectionalLight(0xf2f8ff,1.7);sun.position.set(8,22,7);sun.castShadow=true;sun.shadow.mapSize.set(1024,1024);sun.shadow.radius=4;sun.shadow.camera.left=-32;sun.shadow.camera.right=32;sun.shadow.camera.top=32;sun.shadow.camera.bottom=-32;sun.shadow.bias=-.00025;scene.add(sun);
const glow=new THREE.PointLight(0xff642e,13,32);glow.position.set(0,5,0);scene.add(glow);
const world=new THREE.Group(),foes=new THREE.Group();scene.add(world,foes);

const material=(c:number,r=.75,m=.15)=>new THREE.MeshStandardMaterial({color:c,roughness:r,metalness:m});
function makeSurfaceTexture(base:string,accent:string,repeat:number){
 const canvas=document.createElement('canvas');canvas.width=canvas.height=512;const ctx=canvas.getContext('2d')!;
 // Deterministic layered finish: satin metal, fine grain, recessed panel seams and fasteners.
 let seed=0x4f1bbcdc;const random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
 ctx.fillStyle=base;ctx.fillRect(0,0,512,512);
 // Keep the base layer uniform so the repeated tile does not reveal a diagonal seam.
 for(let i=0;i<14500;i++){
  const light=random()>.53;ctx.fillStyle=light?'rgba(225,239,248,.045)':'rgba(0,0,0,.075)';
  const x=random()*512,y=random()*512,w=light?random()*2.2+.35:random()*1.4+.25;
  ctx.fillRect(x,y,w,light ? .7 : 1.4);
 }
 // Repeating 128px panel modules with inset bevels.
 for(let y=0;y<512;y+=128)for(let x=0;x<512;x+=128){
  const inset=7;
  ctx.fillStyle='rgba(0,0,0,.18)';ctx.fillRect(x+inset,y+inset,114,114);
  ctx.strokeStyle='rgba(210,230,242,.16)';ctx.lineWidth=1;ctx.strokeRect(x+inset+.5,y+inset+.5,113,113);
  ctx.strokeStyle='rgba(0,0,0,.34)';ctx.lineWidth=2;ctx.strokeRect(x+inset+3,y+inset+3,107,107);
  const glint=ctx.createLinearGradient(x+10,y+10,x+118,y+118);glint.addColorStop(0,'rgba(255,255,255,.055)');glint.addColorStop(.5,'rgba(255,255,255,0)');glint.addColorStop(1,'rgba(0,0,0,.08)');ctx.fillStyle=glint;ctx.fillRect(x+10,y+10,108,108);
  ctx.fillStyle='rgba(5,10,15,.8)';
  for(const [bx,by] of [[14,14],[114,14],[14,114],[114,114]]){ctx.beginPath();ctx.arc(x+bx,y+by,2.2,0,Math.PI*2);ctx.fill();}
  ctx.fillStyle=accent;ctx.globalAlpha=.7;ctx.fillRect(x+17,y+17,18,2);ctx.globalAlpha=1;
 }
 // Subtle directional brushing catches highlights without looking like a flat grid.
 ctx.save();ctx.globalAlpha=.12;ctx.strokeStyle='rgba(220,235,245,.35)';ctx.lineWidth=.65;
 for(let y=0;y<512;y+=3){ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(512,y);ctx.stroke();}
 ctx.restore();
 const texture=new THREE.CanvasTexture(canvas);texture.colorSpace=THREE.SRGBColorSpace;texture.wrapS=texture.wrapT=THREE.RepeatWrapping;texture.repeat.set(repeat,repeat);texture.anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy());return texture;
}
function makeSurfaceDetailMap(repeat:number,kind:'height'|'roughness'){
 const canvas=document.createElement('canvas');canvas.width=canvas.height=512;
 const ctx=canvas.getContext('2d',{willReadFrequently:true})!;
 const image=ctx.createImageData(512,512);
 let seed=0x51f15e;
 const random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
 for(let y=0;y<512;y++)for(let x=0;x<512;x++){
  const i=(y*512+x)*4;
  const grain=(random()-.5)*(kind==='height'?34:42);
  const panelSeam=(x%128<3||y%128<3)?(kind==='height'?-28:30):0;
  const broad=(Math.sin(x*.047)+Math.sin(y*.061)+Math.sin((x+y)*.019))*4;
  const value=Math.max(0,Math.min(255,(kind==='height'?128:176)+grain+panelSeam+broad));
  image.data[i]=image.data[i+1]=image.data[i+2]=value;image.data[i+3]=255;
 }
 ctx.putImageData(image,0,0);
 const texture=new THREE.CanvasTexture(canvas);texture.wrapS=texture.wrapT=THREE.RepeatWrapping;texture.repeat.set(repeat,repeat);texture.anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy());return texture;
}
const floorMat=material(0x343e49,.88,.18),wallMat=material(0x66727e,.72,.34),darkMat=material(0x151f2b,.48,.62);
floorMat.bumpMap=makeSurfaceDetailMap(9,'height');floorMat.bumpScale=.055;floorMat.roughnessMap=makeSurfaceDetailMap(9,'roughness');
wallMat.bumpMap=makeSurfaceDetailMap(5,'height');wallMat.bumpScale=.035;wallMat.roughnessMap=makeSurfaceDetailMap(5,'roughness');
darkMat.bumpMap=makeSurfaceDetailMap(4,'height');darkMat.bumpScale=.022;darkMat.roughnessMap=makeSurfaceDetailMap(4,'roughness');
floorMat.map=makeSurfaceTexture('#242e39','#718391',9);wallMat.map=makeSurfaceTexture('#455462','#ff6b35',5);darkMat.map=makeSurfaceTexture('#101a26','#68e5ff',4);
floorMat.needsUpdate=wallMat.needsUpdate=darkMat.needsUpdate=true;
const orangeMat=new THREE.MeshStandardMaterial({color:0xff6b35,emissive:0x8f2410,emissiveIntensity:.82,metalness:.22,roughness:.34});
const parkourMat=material(0x263746,.48,.72),parkourEdgeMat=new THREE.MeshStandardMaterial({color:0x3bc8e8,emissive:0x12617b,emissiveIntensity:1.25,metalness:.58,roughness:.3});
const blueMat=new THREE.MeshStandardMaterial({color:0x4e9acb,emissive:0x153b5b,emissiveIntensity:1.1});
const box=new THREE.BoxGeometry(1,1,1),colliders:THREE.Box3[]=[];
function block(x:number,y:number,z:number,sx:number,sy:number,sz:number,mat:THREE.Material,solid=true){const m=new THREE.Mesh(box,mat);m.position.set(x,y,z);m.scale.set(sx,sy,sz);m.castShadow=solid;m.receiveShadow=true;world.add(m);if(solid)colliders.push(new THREE.Box3().setFromObject(m));return m;}
const trimMat=material(0x9aabb8,.38,.78),panelMat=material(0x263744,.52,.68),ventMat=material(0x101d27,.62,.5);
const coolStrip=new THREE.MeshBasicMaterial({color:0x48dfff}),warmStrip=new THREE.MeshBasicMaterial({color:0xff6b35}),warningStrip=new THREE.MeshBasicMaterial({color:0xffc45b});
type ArtBoxInstance={x:number;y:number;z:number;sx:number;sy:number;sz:number;mat:THREE.Material};
type ArtPipeInstance={x:number;y:number;z:number;r:number;length:number;mat:THREE.Material;axis:'x'|'y'|'z'};
let activeArtBoxes:ArtBoxInstance[]=[],activeArtPipes:ArtPipeInstance[]=[];
function artBox(x:number,y:number,z:number,sx:number,sy:number,sz:number,mat:THREE.Material){activeArtBoxes.push({x,y,z,sx,sy,sz,mat});}
function artCylinder(x:number,y:number,z:number,r:number,length:number,mat:THREE.Material,axis:'x'|'y'|'z'='y'){activeArtPipes.push({x,y,z,r,length,mat,axis});}
function dressIndustrialSpace(width:number,depth:number,centerZ:number,ceilingY:number){
 activeArtBoxes=[];activeArtPipes=[];
 const halfW=width/2,halfD=depth/2,startZ=centerZ-halfD+3,endZ=centerZ+halfD-3;
 // A clean motorsport-paddock language: large architectural panels, deliberate light rails,
 // and a small number of structural frames. Instancing keeps the Quest draw-call budget low.
 for(const side of [-1,1]){
  const wallX=side*(halfW-.52),accent=side<0?coolStrip:warmStrip;
  for(let z=startZ;z<=endZ;z+=7){
   artBox(wallX,4.7,z,.2,5.8,6.25,panelMat);
   artBox(wallX-side*.12,4.7,z,.055,5.35,5.8,trimMat);
   artBox(wallX-side*.16,7.25,z,.06,.055,5.45,accent);
   artBox(wallX-side*.16,2.15,z,.06,.055,4.7,accent);
   artBox(wallX-side*.17,4.7,z-2.9,.07,5.1,.09,trimMat);
   artBox(wallX-side*.17,4.7,z+2.9,.07,5.1,.09,trimMat);
  }
  for(let z=startZ+3;z<endZ;z+=14){
   artBox(wallX-side*.2,4.7,z,.22,7.1,.28,trimMat);
   artCylinder(side*(halfW-1.05),8.05,z,.12,6.1,trimMat,'z');
  }
  artCylinder(side*(halfW-1.3),8.22,centerZ,.075,depth-5,accent,'z');
 }
 // Overhead gantries establish scale and rhythm without filling the ceiling with small parts.
 for(let z=startZ+2;z<endZ;z+=12){
  artBox(0,ceilingY-.55,z,width-1.4,.34,.5,trimMat);
  artBox(0,ceilingY-.32,z,width-2.4,.055,.12,ventMat);
  artBox(0,ceilingY-.28,z-1.1,3.4,.045,.12,coolStrip);
  artBox(0,ceilingY-.28,z+1.1,3.4,.045,.12,warmStrip);
 }
 // Floor lane markings guide forward motion and reinforce the track-inspired identity.
 for(const side of [-1,1]){
  artBox(side*width*.34,.035,centerZ,.055,.025,depth-7,side<0?coolStrip:warmStrip);
  artBox(side*width*.22,.026,centerZ,.035,.02,depth-7,ventMat);
 }
 artBox(0,.026,centerZ,.035,.02,depth-7,trimMat);
 for(const end of [-1,1]){
  const z=centerZ+end*(halfD-.55);
  artBox(0,4.55,z,width-1.2,7.2,.24,panelMat);
  artBox(0,7.95,z-end*.18,width-2,.1,.14,warningStrip);
  for(const side of [-1,1])artBox(side*(width*.32),4.5,z-end*.2,.12,5.6,.14,trimMat);
 }
 const boxGroups=new Map<THREE.Material,ArtBoxInstance[]>();
 for(const item of activeArtBoxes){const list=boxGroups.get(item.mat)||[];list.push(item);boxGroups.set(item.mat,list);}
 const dummy=new THREE.Object3D();
 for(const [mat,items] of boxGroups){
  const mesh=new THREE.InstancedMesh(box,mat,items.length);
  items.forEach((item,index)=>{dummy.position.set(item.x,item.y,item.z);dummy.rotation.set(0,0,0);dummy.scale.set(item.sx,item.sy,item.sz);dummy.updateMatrix();mesh.setMatrixAt(index,dummy.matrix);});
  mesh.instanceMatrix.needsUpdate=true;mesh.castShadow=true;mesh.receiveShadow=true;world.add(mesh);
 }
 const pipeGroups=new Map<THREE.Material,ArtPipeInstance[]>();
 for(const item of activeArtPipes){const list=pipeGroups.get(item.mat)||[];list.push(item);pipeGroups.set(item.mat,list);}
 const pipeGeo=new THREE.CylinderGeometry(1,1,1,12);
 for(const [mat,items] of pipeGroups){
  const mesh=new THREE.InstancedMesh(pipeGeo,mat,items.length);
  items.forEach((item,index)=>{dummy.position.set(item.x,item.y,item.z);dummy.rotation.set(item.axis==='z'?Math.PI/2:0,0,item.axis==='x'?Math.PI/2:0);dummy.scale.set(item.r,item.length,item.r);dummy.updateMatrix();mesh.setMatrixAt(index,dummy.matrix);});
  mesh.instanceMatrix.needsUpdate=true;mesh.castShadow=true;mesh.receiveShadow=true;world.add(mesh);
 }
 for(let z=startZ+8;z<endZ;z+=16){
  const light=new THREE.PointLight(Math.floor((z-startZ)/16)%2===0?0x69dfff:0xff925c,13,18,2);
  light.position.set(0,ceilingY-2.1,z);scene.add(light);arenaLights.push(light);
 }
 activeArtBoxes=[];activeArtPipes=[];
}
function clear(g:THREE.Group){const disposed=new Set<THREE.Material>();for(const o of [...g.children]){g.remove(o);o.traverse(child=>{if(child instanceof THREE.Mesh){if(child.geometry!==box)child.geometry.dispose();const mats=Array.isArray(child.material)?child.material:[child.material];for(const mat of mats){if(!([floorMat,wallMat,darkMat,orangeMat,blueMat,gunDark,gunEdge,gunAccent,gunBlue,hitProxyMaterial] as THREE.Material[]).includes(mat)&&!disposed.has(mat)){mat.dispose();disposed.add(mat);}}}});}}
let mode:Mode='menu',stage=1,score=0,kills=0,hp=100,maxHp=100,damageBoost=1,fireRateBoost=1,abilityRegen=8,combo=1,bestCombo=1,comboTime=0,distance=0,bestSpeed=0,hurtIFrames=0,dailyRun=false,dailyModifier=0,trainingRun=false,dailySession=false;
let flowChainCount=0,flowChainTimer=0,flowSustainTimer=0;
const dailyContracts=['OVERCLOCK // DOUBLE ABILITY REGEN','HARD RESET // 35% MORE INCOMING DAMAGE · +40% SCORE','SCAVENGER // KILLS RESTORE AMMO'];
function currentFlowTier(){return combo>=FEEL.flowTier4?4:combo>=FEEL.flowTier3?3:combo>=FEEL.flowTier2?2:1;}
function flowTierName(){return ['BASE','SURGE','RUSH','APEX'][currentFlowTier()-1];}
function flowDamageMultiplier(){return 1+(currentFlowTier()-1)*FEEL.flowDamagePerTier;}
let weapon:Weapon='ARC',reloadWeapon:Weapon|null=null,mag:Record<Weapon,number>={ARC:12,BREACH:6,RAIL:4},reserve:Record<Weapon,number>={ARC:72,BREACH:30,RAIL:20};
const weaponData:Record<Weapon,{name:string;damage:number;rate:number;reload:number;spread:number;size:number}>={ARC:{name:'ARC PISTOL',damage:28,rate:.19,reload:1.1,spread:.006,size:12},BREACH:{name:'BREACH SHOTGUN',damage:17,rate:.72,reload:1.5,spread:.075,size:6},RAIL:{name:'RAIL PRECISION',damage:105,rate:1.05,reload:1.8,spread:0,size:4}};
let enemies:Enemy[]=[];
const enemyProjectiles:EnemyProjectile[]=[];
const pickups:Pickup[]=[];
const launchPads:LaunchPad[]=[];
const explosives:Explosive[]=[];
const kineticBarriers:KineticBarrier[]=[];
let hazardTimer=0,hazardHitCooldown=0,hazardCycle=-1;
const hazardBeam=new THREE.Mesh(new THREE.BoxGeometry(52,.22,.34),new THREE.MeshBasicMaterial({color:0xff9a42,transparent:true,opacity:.9,depthWrite:false}));hazardBeam.position.y=.58;hazardBeam.visible=false;hazardBeam.renderOrder=25;scene.add(hazardBeam);
const keys=new Set<string>(),velocity=new THREE.Vector3(),position=new THREE.Vector3(0,1.7,8),forward=new THREE.Vector3(),right=new THREE.Vector3(),move=new THREE.Vector3();
let yaw=0,pitch=0,grounded=false,airJumps=1,sliding=false,slideTime=0,slideCooldown=0,pulseCooldown=0,airDashCooldown=0,airDashCarry=0,airDashStyleTime=0,slideNeedsRelease=false,landingKick=0,wasGrounded=true,wallrun=0,wallSide=0,settingsReturn:Mode='menu',coyote=0,jumpBuffer=0,grapple:THREE.Vector3|null=null,grappleCD=0,fireCD=0,reloadTime=0,overdrive=0,ability=100,noticeTime=0,walkPhase=0;
const ray=new THREE.Raycaster(),clock=new THREE.Clock();
const visualEffects:{object:THREE.Object3D;life:number}[]=[];
const hitProxyMaterial=new THREE.MeshBasicMaterial({transparent:true,opacity:0,colorWrite:false,depthWrite:false});
function disposeEnemy(e:Enemy){const geometries=new Set<THREE.BufferGeometry>(),materials=new Set<THREE.Material>();e.root.traverse(o=>{if(o instanceof THREE.Mesh){if(o.geometry!==box)geometries.add(o.geometry);const list=Array.isArray(o.material)?o.material:[o.material];for(const m of list)if(m!==hitProxyMaterial)materials.add(m);}});geometries.forEach(g=>g.dispose());materials.forEach(m=>m.dispose());}
const shotGeometry=new THREE.BufferGeometry();shotGeometry.setAttribute('position',new THREE.BufferAttribute(new Float32Array(6),3));
const shotMaterial=new THREE.LineBasicMaterial({color:0xffd18a,transparent:true,opacity:1,depthTest:false});
const playerShot=new THREE.Line(shotGeometry,shotMaterial);playerShot.renderOrder=30;playerShot.visible=false;scene.add(playerShot);
const muzzleFlash=new THREE.Mesh(new THREE.SphereGeometry(.12,8,6),new THREE.MeshBasicMaterial({color:0xffc078,transparent:true,opacity:0,depthWrite:false}));muzzleFlash.visible=false;viewModel.add(muzzleFlash);muzzleFlash.position.set(.12,.02,-.78);
const speedLineCount=FEEL.speedLineCount,speedLinePositions=new Float32Array(speedLineCount*6),speedLineGeometry=new THREE.BufferGeometry();
speedLineGeometry.setAttribute('position',new THREE.BufferAttribute(speedLinePositions,3));
const speedLineMaterial=new THREE.LineBasicMaterial({color:0xd8f5ff,transparent:true,opacity:0,depthWrite:false});
const speedLines=new THREE.LineSegments(speedLineGeometry,speedLineMaterial);speedLines.frustumCulled=false;speedLines.renderOrder=40;camera.add(speedLines);
let playerShotLife=0,muzzleLife=0,baseFov=94,hitstopRemaining=0,slowMotionRemaining=0,sectorClearDelay=0,sectorClearStarted=false,slideJumpCarry=0;
function addTracer(from:THREE.Vector3,to:THREE.Vector3,color:number=0xffb15e,life=.2){const glowGeo=new THREE.BufferGeometry().setFromPoints([from,to]);const glow=new THREE.Line(glowGeo,new THREE.LineBasicMaterial({color:0xff7138,transparent:true,opacity:.32,depthTest:false}));glow.renderOrder=19;scene.add(glow);visualEffects.push({object:glow,life});const geo=new THREE.BufferGeometry().setFromPoints([from,to]);const line=new THREE.Line(geo,new THREE.LineBasicMaterial({color,transparent:true,opacity:1,depthTest:false}));line.renderOrder=20;scene.add(line);visualEffects.push({object:line,life});}
function addDeathBurst(at:THREE.Vector3,color:number){
 const group=new THREE.Group();group.position.copy(at);group.userData.effect='death-burst';
 const ring=new THREE.Mesh(new THREE.TorusGeometry(.42,.055,6,20),new THREE.MeshBasicMaterial({color,transparent:true,opacity:.95}));
 ring.rotation.x=Math.PI/2;ring.position.y=.8;group.add(ring);
 for(let i=0;i<12;i++){
   const a=i/12*Math.PI*2,len=.8+Math.random()*.9;
   const from=new THREE.Vector3(Math.cos(a)*.18,.8+Math.random()*.35,Math.sin(a)*.18);
   const to=new THREE.Vector3(Math.cos(a)*len,.8+(Math.random()-.5)*.8,Math.sin(a)*len);
   const line=new THREE.Line(new THREE.BufferGeometry().setFromPoints([from,to]),new THREE.LineBasicMaterial({color,transparent:true,opacity:.95}));
   group.add(line);
 }
 scene.add(group);visualEffects.push({object:group,life:.42});
}
function launchEnemyProjectile(from:THREE.Vector3,target:THREE.Vector3,speed:number,damage:number){
 const direction=target.clone().sub(from).normalize();
 const mesh=new THREE.Mesh(new THREE.CapsuleGeometry(.12,.62,4,8),new THREE.MeshBasicMaterial({color:0xff3d82}));
 mesh.position.copy(from);mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),direction);scene.add(mesh);
 enemyProjectiles.push({mesh,velocity:direction.multiplyScalar(speed),damage,life:3.2});
}
function spawnPickup(at:THREE.Vector3){
 const root=new THREE.Group();root.position.copy(at);root.position.y=Math.max(.8,root.position.y+.65);
 const crate=new THREE.Mesh(new THREE.BoxGeometry(.62,.42,.62),new THREE.MeshStandardMaterial({color:0x174b3c,emissive:0x0b382b,emissiveIntensity:.45,metalness:.35,roughness:.45}));root.add(crate);
 const crossMat=new THREE.MeshBasicMaterial({color:0x8dffbf});root.add(new THREE.Mesh(new THREE.BoxGeometry(.12,.3,.68),crossMat),new THREE.Mesh(new THREE.BoxGeometry(.68,.3,.12),crossMat));scene.add(root);pickups.push({root,life:12,phase:Math.random()*Math.PI*2});
}
function clearPickups(){for(const p of pickups){scene.remove(p.root);p.root.traverse(o=>{if(o instanceof THREE.Mesh){o.geometry.dispose();const ms=Array.isArray(o.material)?o.material:[o.material];ms.forEach(m=>m.dispose());}});}pickups.length=0;}
function updatePickups(dt:number){
 for(let i=pickups.length-1;i>=0;i--){const p=pickups[i];p.life-=dt;p.phase+=dt*3.5;p.root.rotation.y+=dt*.35;p.root.position.y+=Math.sin(p.phase)*dt*.035;
   const dist=p.root.position.distanceTo(position);
   if(dist<1.65){const oldHp=hp;hp=Math.min(maxHp,hp+20);const oldAmmo=reserve.ARC+reserve.BREACH+reserve.RAIL;reserve.ARC=Math.min(180,reserve.ARC+24);reserve.BREACH=Math.min(72,reserve.BREACH+12);reserve.RAIL=Math.min(48,reserve.RAIL+8);const ammoGained=reserve.ARC+reserve.BREACH+reserve.RAIL-oldAmmo;score+=150;note('SUPPLY CACHE // +'+(hp-oldHp)+' HP · +'+ammoGained+' AMMO');sound(760,.12,'sine',.045);hud();p.life=0;}
   if(p.life<=0){scene.remove(p.root);p.root.traverse(o=>{if(o instanceof THREE.Mesh){o.geometry.dispose();const ms=Array.isArray(o.material)?o.material:[o.material];ms.forEach(m=>m.dispose());}});pickups.splice(i,1);}
 }
}
function clearEnemyProjectiles(){for(const p of enemyProjectiles){scene.remove(p.mesh);p.mesh.geometry.dispose();const materials=p.mesh.material; if(Array.isArray(materials))materials.forEach(m=>m.dispose());else materials.dispose();}enemyProjectiles.length=0;}
function kineticPulse(){if(mode!=='playing'&&mode!=='training'&&mode!=='expedition'&&mode!=='trial')return;if(ability<50||pulseCooldown>0){note(pulseCooldown>0?'PULSE RECHARGING':'NOT ENOUGH OVERDRIVE // NEED 50%');return;}ability-=50;pulseCooldown=4.5;const ring=new THREE.Mesh(new THREE.TorusGeometry(1,.055,8,48),new THREE.MeshBasicMaterial({color:0x77e8ff,transparent:true,opacity:.95,depthWrite:false}));ring.rotation.x=Math.PI/2;ring.position.set(position.x,.12,position.z);ring.userData.effect='pulse';scene.add(ring);visualEffects.push({object:ring,life:.48});let hitCount=0;for(const e of enemies){if(!e.alive)continue;const away=e.root.position.clone().sub(position),dist=away.length();if(dist<10){damage(e,e.boss?38:65,false,'PULSE BREAK');away.y=0;if(away.lengthSq()>.001)e.root.position.addScaledVector(away.normalize(),e.boss?1.1:3.1);hitCount++;}}for(const barrel of [...explosives])if(barrel.alive&&barrel.root.position.distanceTo(position)<10)detonateVolatile(barrel);for(let i=enemyProjectiles.length-1;i>=0;i--){const p=enemyProjectiles[i];if(p.mesh.position.distanceTo(position)<10){scene.remove(p.mesh);p.mesh.geometry.dispose();(p.mesh.material as THREE.Material).dispose();enemyProjectiles.splice(i,1);}}note('KINETIC PULSE // '+hitCount+' HOSTILES DISRUPTED');sound(125,.24,'sawtooth',.07);hud();}
function perfectLanding(late:boolean){landAwarded=true;landGrace=0;perfectCount++;const s0=Math.hypot(velocity.x,velocity.z);if(s0<.5)return;const base=late?Math.max(s0,landSpeedPre):s0,s=Math.min(MOMENTUM.hardCeiling,base+skillGain(MOMENTUM.perfectBoost,base)),k=s/s0;velocity.x*=k;velocity.z*=k;sound(990,.07,'sine',.05);sound(1480,.12,'sine',.035);note('PERFECT LANDING // +'+(s-s0).toFixed(1)+' M/S');const f=document.getElementById('perfect-flash');if(f){f.classList.remove('go');void f.offsetWidth;f.classList.add('go');}if(gauntletRun&&gauntlet)gauntletPerfectFx(gauntlet,gauntletHost);}
function toggleSprint(){sprintOn=!sprintOn;sound(sprintOn?640:360,.06,'sine',.035);shownSpeed=-1;refreshFastHud();}
function arenaDashFail(t:string){dashFlash=.9;dashFlashText=t;sound(140,.12,'square',.05);note(t);}
function airDash(){if(mode!=='playing'&&mode!=='training'&&mode!=='expedition'&&mode!=='trial')return;
 // Arena dash: always available (no energy, on the ground too, ARENA_DASH.cooldown); locked only for a moment after being hit, and that is shown.
 if(raceRun&&race?.fight){if(race.fight.jammed[0]){arenaDashFail('JAMMED // NO DASH IN HERE');return;}if(playerDashLock>0){arenaDashFail('HIT LOCK // NO DASH '+playerDashLock.toFixed(1)+' S');return;}if(airDashCooldown>0){dashQueue=ARENA_DASH.cooldown+.05;return;}const direction=new THREE.Vector3();camera.getWorldDirection(direction);direction.y=0;if(direction.lengthSq()<.001)direction.set(0,0,-1);direction.normalize();arenaDashVelocity(velocity,direction.x,direction.z);if(!grounded&&!airLiftUsed&&ARENA_DASH.airLift){velocity.y=Math.max(velocity.y,FEEL.airDashVertical);airLiftUsed=true;}airDashCooldown=ARENA_DASH.cooldown;airDashCarry=FEEL.airDashCarryTime;airDashStyleTime=FEEL.airDashStyleWindow;dashFromGround=grounded;if(!grounded)dashedInAir=true;sound(grounded?380:520,.14,'sawtooth',.06);sound(1240,.08,'sine',.04);hud();return;}if(grounded){note('AIR DASH // LEAVE THE GROUND FIRST');return;}if(airDashCooldown>0||ability<FEEL.airDashAbilityCost){note(airDashCooldown>0?'AIR DASH RECHARGING':'AIR DASH // NEED 20% ENERGY');return;}const direction=new THREE.Vector3();camera.getWorldDirection(direction);direction.y=0;if(direction.lengthSq()<.001)direction.set(0,0,-1);direction.normalize();ability-=FEEL.airDashAbilityCost;airDashCooldown=FEEL.airDashCooldown;airDashCarry=FEEL.airDashCarryTime;dashedInAir=true;airDashStyleTime=FEEL.airDashStyleWindow;const dashFrom=Math.hypot(velocity.x,velocity.z),dashSpeed=Math.min(MOMENTUM.hardCeiling,dashFrom+skillGain(MOMENTUM.dashBoost,dashFrom));velocity.x=direction.x*dashSpeed;velocity.z=direction.z*dashSpeed;velocity.y=Math.max(velocity.y,FEEL.airDashVertical);const from=position.clone().add(new THREE.Vector3(0,-.65,0));addTracer(from,from.clone().addScaledVector(direction,-4.5),0x78eaff,.28);sound(520,.16,'sawtooth',.06);sound(1240,.1,'sine',.04);if(gauntletRun&&gauntlet)gauntletDashFx(gauntlet,gauntletHost);note('AIR DASH // MOMENTUM EXTENDED');hud();}
function updateLaunchPads(dt:number){for(const pad of launchPads){pad.cooldown=Math.max(0,pad.cooldown-dt);if(pad.cooldown<=0&&grounded&&Math.hypot(position.x-pad.x,position.z-pad.z)<1.35){velocity.y=14.2;velocity.x+=forward.x*3.2;velocity.z+=forward.z*3.2;grounded=false;coyote=0;airJumps=1;pad.cooldown=1.45;sound(440,.16,'sine',.055);note('KINETIC LAUNCH // CHAIN YOUR AIR JUMP');}}}
function updateHazard(dt:number){
 if(mode!=='playing'||stage%4!==0){hazardBeam.visible=false;return;}
 hazardTimer+=dt;if(hazardHitCooldown>0)hazardHitCooldown=Math.max(0,hazardHitCooldown-dt);
 const cycle=Math.floor(hazardTimer/7),phase=hazardTimer%7;
 if(cycle!==hazardCycle){hazardCycle=cycle;note('OVERLOAD SWEEP // WATCH THE FLOOR');}
 if(phase<1.5){hazardBeam.visible=true;hazardBeam.position.z=-20; (hazardBeam.material as THREE.MeshBasicMaterial).color.setHex(0xffa044);(hazardBeam.material as THREE.MeshBasicMaterial).opacity=.45+.25*Math.sin(phase*8);}
 else if(phase<3.5){const progress=(phase-1.5)/2;hazardBeam.visible=true;hazardBeam.position.z=-20+40*progress;(hazardBeam.material as THREE.MeshBasicMaterial).color.setHex(0xff244f);(hazardBeam.material as THREE.MeshBasicMaterial).opacity=1;
   if(Math.abs(position.z-hazardBeam.position.z)<.85&&Math.abs(position.x)<25&&position.y<2.65&&hazardHitCooldown<=0){hurt(14);hazardHitCooldown=.85;note('OVERLOAD HIT // JUMP THE SWEEP');}
 }else hazardBeam.visible=false;
}
function updateEnemyProjectiles(dt:number){
 for(let i=enemyProjectiles.length-1;i>=0;i--){const p=enemyProjectiles[i],step=p.velocity.length()*dt;p.life-=dt;
   ray.set(p.mesh.position,p.velocity.clone().normalize());ray.far=step+.16;
   const blocked=ray.intersectObjects(world.children,true).length>0;
   p.mesh.position.addScaledVector(p.velocity,dt);
   if(!blocked&&p.mesh.position.distanceTo(position)<.78){hurt(p.damage);p.life=0;}
   if(blocked)p.life=0;
   if(p.life<=0){scene.remove(p.mesh);p.mesh.geometry.dispose();const materials=p.mesh.material;if(Array.isArray(materials))materials.forEach(m=>m.dispose());else materials.dispose();enemyProjectiles.splice(i,1);}
 }
}
function note(t:string){$('#notice').textContent=t;noticeTime=1.8;}
let audioContext:AudioContext|null=null,windOscillator:OscillatorNode|null=null,windGain:GainNode|null=null;function sound(freq:number,dur=.08,type:OscillatorType='sawtooth',vol=.035){try{const c=audioContext??(audioContext=new AudioContext());if(!windOscillator){windOscillator=c.createOscillator();windGain=c.createGain();windOscillator.type='sawtooth';windOscillator.frequency.value=FEEL.windBasePitch;windGain.gain.value=.0001;windOscillator.connect(windGain);windGain.connect(c.destination);windOscillator.start();}const o=c.createOscillator(),g=c.createGain();o.type=type;o.frequency.value=freq;g.gain.setValueAtTime(vol,c.currentTime);g.gain.exponentialRampToValueAtTime(.001,c.currentTime+dur);o.connect(g);g.connect(c.destination);o.start();o.stop(c.currentTime+dur);}catch{}}
function ui(next:Mode){mode=next;const screenId=next==='paused'?'pause':next;for(const id of ['menu','modes','pause','dead','settings','stats','upgrade','archive','research','extracted','trial-result','howto-offer','online'])$('#'+id).classList.toggle('hidden',id!==screenId);$('#extract-tracker').classList.toggle('hidden',next!=='expedition');$('#hud').classList.toggle('active',next==='playing'||next==='training'||next==='expedition'||next==='trial');if(next!=='playing'&&next!=='training'&&next!=='expedition'&&next!=='trial'&&document.pointerLockElement)document.exitPointerLock();$('#hint').classList.toggle('hidden',next!=='playing'&&next!=='training'&&next!=='expedition'&&next!=='trial');}
function setWeaponModel(){const v=weapon==='ARC'?{body:[1,1,1],barrel:1,top:[1,1,1]}:weapon==='BREACH'?{body:[1.28,1.12,1.2],barrel:1.45,top:[1.15,1.2,1.25]}:{body:[.92,.95,1.28],barrel:2.05,top:[.9,.9,1.65]};gunBody.scale.set(...v.body as [number,number,number]);gunBarrel.scale.z=v.barrel;gunBarrel.visible=weapon!=='BREACH';breachBarrels.forEach(m=>m.visible=weapon==='BREACH');railCoil.visible=weapon==='RAIL';railSight.visible=weapon==='RAIL';gunSide.visible=weapon!=='RAIL';gunTop.scale.set(...v.top as [number,number,number]);gunBarrel.position.z=weapon==='ARC' ? -0.42 : weapon==='BREACH' ? -0.5 : -0.66;if(!renderer.xr.isPresenting)viewModel.position.x=weapon==='BREACH' ? 0.38 : 0.34;viewModel.position.z=weapon==='RAIL'?-.72:-.62;}
function registerFlowTrick(label:string,basePoints:number){
 flowChainCount=Math.min(12,flowChainCount+1);flowChainTimer=4.2;combo=Math.min(8,combo+.22);comboTime=4.5;bestCombo=Math.max(bestCombo,combo);
 const reward=Math.round(basePoints*combo);score+=reward;if(flowChainCount>=3)ability=Math.min(100,ability+2);
 note('FLOW CHAIN x'+flowChainCount+' // '+label+' +'+reward);sound(430+flowChainCount*42,.075,'triangle',.035);hud();
}
function hud(){setWeaponModel();$('#stage').textContent=String(stage).padStart(2,'0');$('#score').textContent=Math.floor(score).toString().padStart(6,'0');$('#health').innerHTML=Math.max(0,Math.ceil(hp))+' <small>/ '+maxHp+' HP</small>';$('#weapon').textContent=weaponData[weapon].name;$('#ammo').textContent=reloadTime>0&&reloadWeapon===weapon?'RELOADING '+reloadTime.toFixed(1)+'s · R':mag[weapon]+' / '+reserve[weapon]+' · R RELOAD';$('#ammo').classList.toggle('ammo-low',mag[weapon]<=Math.max(1,Math.ceil(weaponData[weapon].size*.25)));$('#ammo').classList.toggle('reloading',reloadTime>0&&reloadWeapon===weapon);$('#combo').textContent='FLOW x'+combo.toFixed(1)+' · '+flowTierName()+(flowChainCount>1?' · CHAIN '+flowChainCount:'');}
function spawn(kind:Kind,p:THREE.Vector3,boss=false,roomIndex=-1){
 const g=new THREE.Group(),colors:Record<Kind,number>={RUNNER:0xff543f,SNIPER:0x27c9ff,TANK:0xffcf3f,DRONE:0xc06bff,INTERCEPTOR:0x9dff45,ANCHOR:0xff9b42};
 const scale=boss?1.55:kind==='TANK'?1.3:kind==='ANCHOR'?1.12:1;
 const armor=material(colors[kind],.34,.62),dark=material(0x111d2a,.42,.72),glowMat=new THREE.MeshStandardMaterial({color:colors[kind],emissive:colors[kind],emissiveIntensity:2.2,roughness:.28,metalness:.35});armor.emissive.setHex(colors[kind]);armor.emissiveIntensity=.16;g.userData.hitMaterial=armor;
 const add=(geo:THREE.BufferGeometry,mat:THREE.Material,x:number,y:number,z:number)=>{const m=new THREE.Mesh(geo,mat);m.position.set(x,y,z);m.castShadow=true;m.receiveShadow=true;g.add(m);return m;};
 if(kind==='ANCHOR'){
   add(new THREE.CylinderGeometry(.7,.95,.48,8),dark,0,.28,0);
   add(new THREE.IcosahedronGeometry(.78*scale,1),armor,0,1.02*scale,0);
   const halo=add(new THREE.TorusGeometry(1.12,.075,8,24),glowMat,0,1.05,0);halo.rotation.x=Math.PI/2;
   for(let leg=0;leg<4;leg++){const a=leg*Math.PI/2,foot=add(new THREE.BoxGeometry(.22,.18,.82),dark,Math.sin(a)*.82,.16,Math.cos(a)*.82);foot.rotation.y=a;}
   const fieldRing=add(new THREE.TorusGeometry(12,.075,8,48),new THREE.MeshBasicMaterial({color:0xff8742,transparent:true,opacity:.72,depthWrite:false}),0,.055,0);fieldRing.rotation.x=Math.PI/2;fieldRing.visible=false;g.userData.fieldRing=fieldRing;
 }else if(kind==='DRONE'){
   const shell=add(new THREE.SphereGeometry(.58*scale,16,12),armor,0,0,0);shell.scale.set(1,.72,1);
   add(new THREE.TorusGeometry(.78*scale,.055,6,24),dark,0,0,0).rotation.x=Math.PI/2;
   add(new THREE.BoxGeometry(.58,.12,.14),glowMat,0,0,-.5*scale);
   for(const side of [-1,1]){
    add(new THREE.CylinderGeometry(.06,.09,.5,8),dark,side*.75,0,0).rotation.z=Math.PI/2;
    const wing=add(new THREE.CapsuleGeometry(.12,.72,4,8),armor,side*.86,.04,.04);wing.rotation.z=side*-.34;wing.rotation.x=.18;
    const thruster=add(new THREE.TorusGeometry(.2,.045,6,16),glowMat,side*.92,-.03,.22);thruster.rotation.y=Math.PI/2;
    add(new THREE.SphereGeometry(.1,10,8),glowMat,side*.92,-.03,.22);
   }
   const sensor=add(new THREE.SphereGeometry(.16,12,8),glowMat,0,.05,-.52);sensor.scale.set(1,.7,.45);
   for(let fin=0;fin<3;fin++){const plate=add(new THREE.BoxGeometry(.07,.28,.42),dark,(fin-1)*.22,.38,.12);plate.rotation.z=(fin-1)*-.18;}
 }else{
   const tall=kind==='TANK'?1.95:1.48,wide=kind==='TANK'?.82:.54;
   const torso=add(new THREE.BoxGeometry(wide*scale,.78*scale,.42*scale),armor,0,.98*scale,0);
   torso.rotation.z=kind==='INTERCEPTOR'?.08:0;
   add(new THREE.BoxGeometry(.48*scale,.16*scale,.48*scale),dark,0,1.48*scale,.02);
   add(new THREE.BoxGeometry(.46*scale,.2*scale,.35*scale),armor,0,1.57*scale,0);
   add(new THREE.BoxGeometry(.42*scale,.13*scale,.08),glowMat,0,1.58*scale,-.2*scale);
   add(new THREE.BoxGeometry(.22*scale,.5*scale,.3*scale),dark,0,.9*scale,.3*scale);
   for(const side of [-1,1]){
     const arm=add(new THREE.BoxGeometry(.2*scale,.62*scale,.24*scale),armor,side*.43*scale,1.02*scale,0);
     arm.rotation.z=side*-.12;
     add(new THREE.BoxGeometry(.23*scale,.62*scale,.28*scale),dark,side*.2*scale,.34*scale,0);
     add(new THREE.BoxGeometry(.13*scale,.16*scale,.18*scale),glowMat,side*.43*scale,.84*scale,-.14*scale);
   }
   if(kind==='SNIPER'){
     add(new THREE.BoxGeometry(.13,.13,1.0),dark,.48*scale,1.05*scale,-.36);
     add(new THREE.CylinderGeometry(.055,.055,.6,8),glowMat,0,1.9*scale,0);
   }
   if(kind==='TANK'){
     for(const side of [-1,1])add(new THREE.BoxGeometry(.38,.35,.5),dark,side*.58,1.34,0);
     add(new THREE.BoxGeometry(.16,.16,.7),glowMat,0,1.04,-.24);
   }
   if(kind==='INTERCEPTOR'){add(new THREE.BoxGeometry(1.2,.12,.3),dark,0,1.25,.08);add(new THREE.BoxGeometry(.12,.4,.12),glowMat,0,.95,-.25);}
   // Layered mechanical silhouette: shoulder shells, exposed joints, chest reactor, backpack and armored shins.
   const chestPlate=add(new THREE.BoxGeometry(wide*scale*.92,.34*scale,.12*scale),trimMat,0,1.12*scale,-.235*scale);chestPlate.rotation.x=-.08;
   const reactorPlate=add(new THREE.BoxGeometry(.22*scale,.28*scale,.055*scale),glowMat,0,1.13*scale,-.31*scale);
   for(const side of [-1,1]){
    const upperArm=add(new THREE.CapsuleGeometry(.105*scale,.38*scale,5,10),armor,side*.48*scale,1.02*scale,.015);upperArm.rotation.z=side*-.16;
    const forearm=add(new THREE.CapsuleGeometry(.115*scale,.32*scale,5,10),dark,side*.54*scale,.68*scale,-.015);forearm.rotation.z=side*-.12;
    const gauntlet=add(new THREE.BoxGeometry(.2*scale,.22*scale,.24*scale),trimMat,side*.55*scale,.49*scale,-.04);
    const shoulder=add(new THREE.SphereGeometry(.27*scale,16,12),armor,side*.47*scale,1.32*scale,-.015);shoulder.scale.set(1,.72,1.12);
    const shoulderCap=add(new THREE.SphereGeometry(.23*scale,16,10),trimMat,side*.47*scale,1.39*scale,-.07);shoulderCap.scale.set(1,.48,1.2);
    add(new THREE.TorusGeometry(.13*scale,.035*scale,6,12),glowMat,side*.47*scale,1.32*scale,-.22*scale).rotation.x=Math.PI/2;
    add(new THREE.SphereGeometry(.105*scale,10,8),dark,side*.47*scale,.91*scale,-.01);
    const thigh=add(new THREE.CapsuleGeometry(.13*scale,.34*scale,5,10),dark,side*.2*scale,.57*scale,.015);thigh.rotation.x=.04;
    const knee=add(new THREE.SphereGeometry(.15*scale,12,8),trimMat,side*.2*scale,.36*scale,-.13*scale);
    const shin=add(new THREE.BoxGeometry(.22*scale,.42*scale,.3*scale),armor,side*.2*scale,.22*scale,-.025);
    shin.rotation.x=-.06;add(new THREE.BoxGeometry(.24*scale,.1*scale,.34*scale),trimMat,side*.2*scale,.075*scale,-.06);
    add(new THREE.CylinderGeometry(.035*scale,.035*scale,.46*scale,8),glowMat,side*.32*scale,1.03*scale,.12*scale);
    add(new THREE.BoxGeometry(.08*scale,.2*scale,.12*scale),trimMat,side*.55*scale,1.03*scale,.03);
   }
   const pack=add(new THREE.BoxGeometry(.42*scale,.62*scale,.22*scale),dark,0,1.08*scale,.28*scale);
   for(const side of [-1,1]){
    const pod=add(new THREE.CylinderGeometry(.12*scale,.16*scale,.62*scale,10),trimMat,side*.2*scale,1.08*scale,.43*scale);pod.rotation.x=Math.PI/2;
    const nozzle=add(new THREE.CylinderGeometry(.1*scale,.14*scale,.1*scale,10),glowMat,side*.2*scale,1.08*scale,.76*scale);nozzle.rotation.x=Math.PI/2;
   }
   for(let vent=0;vent<4;vent++)add(new THREE.BoxGeometry(.3*scale,.035*scale,.035*scale),trimMat,0,(.88+vent*.12)*scale,.405*scale);
   for(let plate=0;plate<3;plate++)add(new THREE.BoxGeometry(.3*scale,.045*scale,.025*scale),glowMat,0,(1.02+plate*.1)*scale,-.305*scale);
 }
 const coreY=kind==='DRONE'?0:kind==='ANCHOR'?1.05:1.58*scale,coreZ=kind==='DRONE'?-1.58:kind==='ANCHOR'?-0.7:-1.18*scale;const core=add(new THREE.SphereGeometry(.24,14,10),new THREE.MeshBasicMaterial({color:0xffe08a}),0,coreY,coreZ);core.scale.setScalar(kind==='DRONE'?1.12:1);const weakpointRing=add(new THREE.TorusGeometry(.34,.045,6,18),new THREE.MeshBasicMaterial({color:0xff7138}),0,coreY,coreZ);weakpointRing.scale.setScalar(kind==='DRONE'?1.12:1);
 const hitProxy=new THREE.Mesh(new THREE.SphereGeometry(kind==='TANK'?1.28:kind==='DRONE'?1.3:kind==='ANCHOR'?1.35:kind==='INTERCEPTOR'?1.08:.98,12,10),hitProxyMaterial);hitProxy.position.set(0,kind==='DRONE'?0:kind==='ANCHOR'?1.02:.94*scale,0);hitProxy.userData.hitTarget=true;g.add(hitProxy);
 const healthBar=new THREE.Group();healthBar.position.set(0,2.35*scale,0);healthBar.visible=boss;const healthBack=new THREE.Mesh(new THREE.PlaneGeometry(1.18,.09),new THREE.MeshBasicMaterial({color:0x101820,transparent:true,opacity:.9,depthWrite:false}));const healthFill=new THREE.Mesh(new THREE.PlaneGeometry(1.1,.055),new THREE.MeshBasicMaterial({color:colors[kind],depthWrite:false}));healthFill.position.z=.01;healthBar.add(healthBack,healthFill);g.add(healthBar);
 g.position.copy(p);foes.add(g);
 const difficulty=1+Math.min(.95,Math.max(0,stage-1)*.065),h=(boss?420:kind==='TANK'?190:kind==='ANCHOR'?150:kind==='DRONE'?42:kind==='SNIPER'?60:kind==='INTERCEPTOR'?115:48)*difficulty;
 enemies.push({root:g,core,hitProxy,healthBar,healthFill,kind,roomIndex,hp:h,max:h,speed:(kind==='RUNNER'?3.8:kind==='INTERCEPTOR'?5.5:kind==='TANK'?1.5:kind==='DRONE'?2.2:0)*(1+Math.min(.55,Math.max(0,stage-1)*.035)),cool:Math.random()+1.3,windup:0,alive:true,boss});
 if(boss){$('#bossbar').classList.remove('hidden');$('#bossname').textContent=stage%25===0?'THE COLOSSUS':stage%10===0?'THE WRAITH':'THE HUNTER';}
}
const arenaLights:THREE.PointLight[]=[];
function buildArena(){clearPickups();hazardTimer=0;hazardHitCooldown=0;hazardCycle=-1;hazardBeam.visible=false;clearEnemyProjectiles();launchPads.length=0;for(const light of arenaLights)scene.remove(light);arenaLights.length=0;colliders.length=0;clear(world);clear(foes);enemies=[];
 // Flat spawn lane, clear sightline, raised side routes and strong landmarks.
 block(0,-.5,0,56,1,56,floorMat);
 block(0,9,-28,56,18,1,wallMat);block(0,9,28,56,18,1,wallMat);
 block(-28,9,0,1,18,56,wallMat);block(28,9,0,1,18,56,wallMat);
 for(let z=-24;z<=22;z+=4){block(-2.8,.025,z,.08,.04,1.8,blueMat,false);block(2.8,.025,z,.08,.04,1.8,blueMat,false);}
 for(const side of [-1,1]){
   block(side*15,2.2,-2,7,.7,25,darkMat);block(side*15,2.62,-2,6.6,.12,24.6,blueMat,false);
   block(side*10,4.6,-12,5,.7,7,darkMat);block(side*10,5,-12,4.7,.1,6.7,orangeMat,false);
   block(side*22,4,0,1,8,38,wallMat);
   for(let z=-18;z<=14;z+=8)block(side*25,3,z,.25,5,.25,orangeMat,false);
 }
 dressIndustrialSpace(56,56,0,12);
 block(0,1.05,-5,5,2.1,1.4,darkMat);block(0,2.14,-5,4.8,.08,1.25,orangeMat,false);
 block(-6,1.3,-13,3,2.6,3,darkMat);block(6,1.3,-13,3,2.6,3,darkMat);
 block(0,.06,19,7,.12,7,orangeMat,false);block(0,5,-25,10,.5,.7,blueMat,false);
 // Launch pads reward routing through the outer lanes and feed directly into the air-movement loop.
 for(const x of [-19,19])for(const z of [-10,10]){const ring=new THREE.Mesh(new THREE.TorusGeometry(1.05,.09,8,24),x<0?blueMat:orangeMat);ring.rotation.x=Math.PI/2;ring.position.set(x,.09,z);world.add(ring);const hub=new THREE.Mesh(new THREE.CylinderGeometry(.55,.7,.12,12),darkMat);hub.position.set(x,.04,z);world.add(hub);launchPads.push({x,z,cooldown:.4});}
 // Stage layouts rotate between distinct combat geometries while preserving the same arena bounds.
 const layout=stage%3;
 if(layout===1){for(const x of [-8,8])for(const z of [-7,7]){block(x,1.35,z,2.2,2.7,2.2,darkMat);block(x,2.74,z,2.05,.08,2.05,orangeMat,false);}block(0,3.25,-16,7,.45,2.2,darkMat);block(0,3.5,-16,6.7,.08,1.9,blueMat,false);}
 else if(layout===2){for(const x of [-12,-4,4,12]){block(x,1.8,-9,2.8,3.6,2.8,darkMat);block(x,3.66,-9,2.65,.08,2.65,x<0?blueMat:orangeMat,false);}block(0,1.15,2,8,2.3,2,darkMat);block(0,2.34,2,7.7,.08,1.8,orangeMat,false);}
 else{for(const z of [-15,-5,5,15]){block(-8,1.1,z,3.2,2.2,1.2,darkMat);block(8,1.1,z,3.2,2.2,1.2,darkMat);}block(0,4.1,-10,10,.5,1.1,darkMat);block(0,4.37,-10,9.7,.08,.9,blueMat,false);}
 // Industrial arena dressing: illuminated pylons, overhead trusses, and lane markers.
 for(const x of [-23,-17,17,23])for(const z of [-22,0,20]){
   const shaft=new THREE.Mesh(new THREE.CylinderGeometry(.38,.58,7,8),darkMat);shaft.position.set(x,3.5,z);world.add(shaft);
   const band=new THREE.Mesh(new THREE.TorusGeometry(.48,.075,6,12),x<0?blueMat:orangeMat);band.rotation.x=Math.PI/2;band.position.set(x,5.9,z);world.add(band);
   const lamp=new THREE.PointLight(x<0?0x3b9dff:0xff7138,5,11);lamp.position.set(x,6.2,z);world.add(lamp);
 }
 for(const z of [-24,-16,-8,0,8,16,24]){
   block(-27,7,z,.35,.18,5,blueMat,false);block(27,7,z,.35,.18,5,orangeMat,false);
 }
 for(const x of [-12,12]){
   block(x,8,-7,8,.28,.35,darkMat,false);
   block(x,8.18,-7,7.5,.06,.12,x<0?blueMat:orangeMat,false);
 }
 // Architectural art pass: a suspended turbine crown, illuminated floor guides, and reinforced wall ribs.
 const crown=new THREE.Group();crown.position.set(0,10.4,-7);world.add(crown);
 const crownOuter=new THREE.Mesh(new THREE.TorusGeometry(8.8,.22,10,64),darkMat);crownOuter.rotation.x=Math.PI/2;crown.add(crownOuter);
 const crownInner=new THREE.Mesh(new THREE.TorusGeometry(7.7,.075,8,64),blueMat);crownInner.rotation.x=Math.PI/2;crownInner.position.y=-.12;crown.add(crownInner);
 for(let i=0;i<12;i++){const a=i/12*Math.PI*2,spoke=new THREE.Mesh(new THREE.BoxGeometry(.16,.18,1.15),i%2?blueMat:orangeMat);spoke.position.set(Math.cos(a)*8.25,0,Math.sin(a)*8.25);spoke.rotation.y=-a;crown.add(spoke);}
 for(const side of [-1,1])for(let z=-22;z<=22;z+=5.5){
   block(side*26.85,3.4,z,.22,6.4,.32,darkMat,false);
   block(side*26.7,6.2,z,.12,.12,1.9,side<0?blueMat:orangeMat,false);
 }
 for(let z=-18;z<=14;z+=8){
   const stripe=new THREE.Mesh(new THREE.BoxGeometry(1.35,.035,.12),new THREE.MeshBasicMaterial({color:z%16===0?0x48d8ff:0xff9a58}));
   stripe.position.set(0,.035,z);world.add(stripe);
   for(const side of [-1,1]){
     const guide=new THREE.Mesh(new THREE.BoxGeometry(.1,.025,2.2),new THREE.MeshBasicMaterial({color:side<0?0x48d8ff:0xff9a58}));
     guide.position.set(side*4.1,.035,z);world.add(guide);
   }
 }
 // Central reactor landmark with stacked emissive rings.
 const reactor=new THREE.Group();reactor.position.set(0,0,-23);world.add(reactor);
 const coreMesh=new THREE.Mesh(new THREE.CylinderGeometry(.65,.9,4.8,10),darkMat);coreMesh.position.y=2.4;reactor.add(coreMesh);
 for(const y of [1.1,2.4,3.7]){const ring=new THREE.Mesh(new THREE.TorusGeometry(1.05,.09,8,24),orangeMat);ring.rotation.x=Math.PI/2;ring.position.y=y;reactor.add(ring);}
 const reactorLight=new THREE.PointLight(0xff642e,16,24);reactorLight.position.set(0,3,-23);scene.add(reactorLight);arenaLights.push(reactorLight);
 position.set(0,1.7,17);lastSafePosition.copy(position);velocity.set(0,0,0);airJumps=1;pulseCooldown=0;yaw=0;pitch=0;playerRig.position.set(position.x,position.y-1.7,position.z);playerRig.rotation.set(0,0,0);camera.position.set(0,renderer.xr.isPresenting?0:1.7,0);camera.rotation.set(pitch,yaw,0,'YXZ');hp=Math.min(maxHp,hp);grounded=true;sliding=false;grapple=null;grappleCD=0;wallrun=0;coyote=.12;
 if(mode!=='training'){
   const count=stage===1?3:stage%5===0?5:stage>=13?7:stage>=9?6:stage%3===0?5:4;
   const types:Kind[]=['RUNNER','RUNNER','SNIPER','DRONE','TANK','INTERCEPTOR'];
   for(let i=0;i<count;i++){
     const xs=[-9,0,9,-14,14,-5,5,0,-18,18,-11,11],zs=[-10,-13,-10,-18,-18,-22,-22,-25,-6,-6,-15,-15];
     const kind=stage===1?(['RUNNER','RUNNER','SNIPER'][i%3] as Kind):stage%5===0?(i===0?'TANK':i===1?'DRONE':i===2?'SNIPER':'INTERCEPTOR'):stage%3===0?(i<2?'INTERCEPTOR':i===2?'DRONE':i===3?'RUNNER':'SNIPER'):types[(i+stage)%types.length];
     spawn(kind,new THREE.Vector3(xs[i],kind==='DRONE'?3:0,zs[i]));
   }
   if(stage%5===0)spawn(stage%10===0?'DRONE':'TANK',new THREE.Vector3(0,stage%10===0?3:0,-21),true);
 }
 $('#bossbar').classList.toggle('hidden',!enemies.some(e=>e.boss));hud();updateObjective();}
function disposeEchoActor(actor:THREE.Group|null){if(!actor)return;actor.parent?.remove(actor);actor.traverse(o=>{if(o instanceof THREE.Mesh){o.geometry.dispose();const mats=Array.isArray(o.material)?o.material:[o.material];mats.forEach(m=>m.dispose());}});}
function createEchoGhost(){
 const ghost=new THREE.Group();const mat=new THREE.MeshBasicMaterial({color:0x65eaff,transparent:true,opacity:.28,depthWrite:false});
 const add=(geometry:THREE.BufferGeometry,x:number,y:number,z:number)=>{const mesh=new THREE.Mesh(geometry,mat);mesh.position.set(x,y,z);ghost.add(mesh);};
 add(new THREE.BoxGeometry(.42,.78,.24),0,1.05,0);add(new THREE.SphereGeometry(.2,10,8),0,1.62,0);
 add(new THREE.BoxGeometry(.15,.58,.16),-.32,1.04,0);add(new THREE.BoxGeometry(.15,.58,.16),.32,1.04,0);
 add(new THREE.BoxGeometry(.18,.68,.2),-.13,.36,0);add(new THREE.BoxGeometry(.18,.68,.2),.13,.36,0);
 const halo=new THREE.Mesh(new THREE.TorusGeometry(.55,.035,6,20),new THREE.MeshBasicMaterial({color:0x65eaff,transparent:true,opacity:.7,depthWrite:false}));halo.position.y=1.85;ghost.add(halo);
 ghost.visible=false;return ghost;
}
function updateEchoPlayback(dt:number){
 if(!echoGhost||!previousEcho||previousEcho.seed!==currentExpeditionSeed)return;
 echoPlayTime+=dt;const sample=sampleEcho(previousEcho,echoPlayTime);
 if(!sample){echoGhost.visible=false;$('#echo-gap').classList.add('hidden');return;}
 echoGhost.visible=true;echoGhost.position.set(sample.x,sample.y-1.7,sample.z);echoGhost.rotation.y=sample.yaw;$('#echo-gap').classList.remove('hidden');$('#echo-gap').textContent='ECHO RUNNER // '+echoGhost.position.distanceTo(position).toFixed(1)+' M SEPARATION';
 if(mode==='expedition'&&!echoRelayActivated&&echoRelayGroup&&echoGhost.position.distanceTo(echoRelayPosition)<3.2){
   echoRelayActivated=true;const bonus=career.unlockedModules.includes('echo-amplifier')?4:2;expeditionUnbanked+=bonus;
   echoRelayGroup.traverse(o=>{if(o instanceof THREE.Mesh){const material=o.material;if(Array.isArray(material))material.forEach(m=>{if(m instanceof THREE.MeshStandardMaterial){m.emissive.setHex(0x48d8ff);m.emissiveIntensity=2;}});else if(material instanceof THREE.MeshStandardMaterial){material.emissive.setHex(0x48d8ff);material.emissiveIntensity=2;}}});
   note('ECHO RELAY SYNCHRONIZED // +'+bonus+' DATA');sound(980,.22,'sine',.06);
 }
}
function spawnKineticBarrier(x:number,z:number){
 const mesh=new THREE.Mesh(new THREE.BoxGeometry(4.35,2.85,.34),new THREE.MeshStandardMaterial({color:0x9a5729,metalness:.68,roughness:.3,emissive:0x8c3c12,emissiveIntensity:.85}));mesh.position.set(x,1.52,z);world.add(mesh);
 const frameMat=new THREE.MeshBasicMaterial({color:0xffad55});for(const side of [-1,1]){const strip=new THREE.Mesh(new THREE.BoxGeometry(.09,2.95,.4),frameMat);strip.position.set(side*2.08,0,0);mesh.add(strip);}
 const collider=new THREE.Box3().setFromObject(mesh);colliders.push(collider);kineticBarriers.push({mesh,collider,active:true});
}
function disposeKineticBarrierMesh(mesh:THREE.Mesh){const disposed=new Set<THREE.Material>();mesh.traverse(o=>{if(o instanceof THREE.Mesh){o.geometry.dispose();const mats=Array.isArray(o.material)?o.material:[o.material];mats.forEach(m=>{if(!disposed.has(m)){m.dispose();disposed.add(m);}});}});}
function clearKineticBarriers(){for(const barrier of kineticBarriers){world.remove(barrier.mesh);const index=colliders.indexOf(barrier.collider);if(index>=0)colliders.splice(index,1);disposeKineticBarrierMesh(barrier.mesh);}kineticBarriers.length=0;}
function breakKineticBarrier(barrier:KineticBarrier){if(!barrier.active)return;barrier.active=false;const index=colliders.indexOf(barrier.collider);if(index>=0)colliders.splice(index,1);world.remove(barrier.mesh);const center=barrier.mesh.position.clone();disposeKineticBarrierMesh(barrier.mesh);addDeathBurst(center,0xffa34f);score+=250;if(mode==='expedition'){expeditionUnbanked+=3;career=updateCareer(career,draft=>{draft.achievements['kinetic-breach']=1;});}note('KINETIC BREACH // +250 SCORE · +3 DATA');sound(180,.2,'sawtooth',.075);hud();}
function spawnVolatile(x:number,z:number){
 const root=new THREE.Group();root.position.set(x,0,z);const shell=new THREE.Mesh(new THREE.CylinderGeometry(.48,.52,1.35,10),new THREE.MeshStandardMaterial({color:0x8e3d27,metalness:.7,roughness:.35,emissive:0x5c170a,emissiveIntensity:.6}));shell.position.y=.72;root.add(shell);
 const bandMat=new THREE.MeshBasicMaterial({color:0xff8a42});for(const y of [.3,1.12]){const band=new THREE.Mesh(new THREE.TorusGeometry(.49,.055,6,16),bandMat);band.rotation.x=Math.PI/2;band.position.y=y;root.add(band);}
 const cap=new THREE.Mesh(new THREE.CylinderGeometry(.2,.2,.12,8),darkMat);cap.position.y=1.43;root.add(cap);world.add(root);explosives.push({root,body:shell,alive:true});
}
function detonateVolatile(barrel:Explosive){
 if(!barrel.alive)return;barrel.alive=false;const center=barrel.root.position.clone().add(new THREE.Vector3(0,.75,0));world.remove(barrel.root);barrel.root.traverse(o=>{if(o instanceof THREE.Mesh){o.geometry.dispose();const mats=Array.isArray(o.material)?o.material:[o.material];mats.forEach(m=>{if(m!==darkMat)m.dispose();});}});
 addDeathBurst(center,0xff8a42);let hit=0;
 for(const enemy of enemies){if(!enemy.alive)continue;const away=enemy.root.position.clone().sub(center),dist=away.length();if(dist<8){damage(enemy,Math.max(18,Math.round(105*(1-dist/8))),false,'VOLATILE CHAIN');away.y=.18;if(away.lengthSq()>.001)enemy.root.position.addScaledVector(away.normalize(),(8-dist)*.34);hit++;}}
 const away=position.clone().sub(center),playerDistance=away.length();if(playerDistance<6){away.y=.2;if(away.lengthSq()>.001){velocity.addScaledVector(away.normalize(),(6-playerDistance)*2.2);velocity.y=Math.max(velocity.y,(6-playerDistance)*1.45);}if(playerDistance<2.4)hurt(8);}
 for(let i=enemyProjectiles.length-1;i>=0;i--){const projectile=enemyProjectiles[i];if(projectile.mesh.position.distanceTo(center)<8){scene.remove(projectile.mesh);projectile.mesh.geometry.dispose();(projectile.mesh.material as THREE.Material).dispose();enemyProjectiles.splice(i,1);}}
 score+=hit*35;note('VOLATILE CHAIN // '+hit+' HOSTILES BLASTED');sound(72,.28,'sawtooth',.085);hud();
}
function clearShardPickups(){
 for(const pickup of shardPickups){scene.remove(pickup.root);pickup.root.traverse(o=>{if(o instanceof THREE.Mesh){o.geometry.dispose();const mats=Array.isArray(o.material)?o.material:[o.material];mats.forEach(m=>m.dispose());}});}
 shardPickups.length=0;
}
// Toggling a PointLight's visibility changes the scene's light count, which forces three.js to
// recompile every lit material (a multi-frame hitch, worst on Quest and old GPUs). Cores keep
// their light in the scene and only fade it, so collecting/unlocking an orb never recompiles.
function setCoreShown(root:THREE.Object3D,shown:boolean){for(const child of root.children){if(child instanceof THREE.PointLight)child.intensity=shown?7:0;else child.visible=shown;}}
function clearRoomObjectives(){
 for(const item of roomObjectivePickups){scene.remove(item.root);item.root.traverse(o=>{if(o instanceof THREE.Mesh){o.geometry.dispose();const mats=Array.isArray(o.material)?o.material:[o.material];mats.forEach(m=>m.dispose());}});}
 for(const item of secretCachePickups){scene.remove(item.root);item.root.traverse(o=>{if(o instanceof THREE.Mesh){o.geometry.dispose();const mats=Array.isArray(o.material)?o.material:[o.material];mats.forEach(m=>m.dispose());}});}
 roomObjectivePickups=[];secretCachePickups=[];expeditionDoors=[];
}
function addExpeditionDoor(roomIndex:number,z:number){
 const make=(x:number)=>{const mesh=new THREE.Mesh(box,parkourMat);mesh.position.set(x,4.5,z);mesh.scale.set(5.05,9,.85);mesh.castShadow=true;mesh.receiveShadow=true;world.add(mesh);return mesh;};
 const left=make(-2.525),right=make(2.525);const leftCollider=new THREE.Box3().setFromObject(left),rightCollider=new THREE.Box3().setFromObject(right);colliders.push(leftCollider,rightCollider);expeditionDoors.push({roomIndex,left,right,leftCollider,rightCollider,progress:0,open:false});
 const stripe=new THREE.Mesh(new THREE.BoxGeometry(9.7,.12,.1),parkourEdgeMat);stripe.position.set(0,8.8,z-.48);world.add(stripe);
}
function addParkourRoute(room:IndustrialRoom){
 const c=room.centerZ;
 // Three authored route patterns preserve the objective but change the movement rhythm.
 // Each jump remains within the current movement system's intended range.
 const routes=[
  [{x:-3.2,top:1.65,z:c+7.1,w:4.2,d:3.4},{x:3.2,top:3.35,z:c+3.1,w:4.0,d:3.1},{x:-3.2,top:5.05,z:c-.9,w:4.0,d:3.1},{x:3.2,top:3.35,z:c-4.9,w:4.0,d:3.1},{x:0,top:1.75,z:c-8.8,w:5.2,d:3.3}],
  [{x:0,top:1.7,z:c+7.2,w:4.8,d:3.5},{x:-3.1,top:3.25,z:c+3.0,w:4.0,d:3.1},{x:3.1,top:4.85,z:c-.8,w:4.0,d:3.1},{x:-3.1,top:3.15,z:c-4.8,w:4.0,d:3.1},{x:0,top:1.75,z:c-8.7,w:5.2,d:3.4}],
  [{x:3.2,top:1.7,z:c+7.0,w:4.2,d:3.4},{x:3.2,top:3.3,z:c+2.8,w:4.0,d:3.0},{x:0,top:4.9,z:c-.8,w:4.2,d:3.0},{x:-3.2,top:3.25,z:c-4.7,w:4.0,d:3.0},{x:-3.2,top:1.75,z:c-8.7,w:4.2,d:3.4}]
 ] as const;
 const steps=routes[room.variant%routes.length];
 const accent=room.variant===1?blueMat:orangeMat;
 for(let i=0;i<steps.length;i++){
  const p=steps[i];
  block(p.x,p.top-.22,p.z,p.w,.44,p.d,parkourMat);
  block(p.x,p.top+.025,p.z,p.w*.92,.055,p.d*.9,parkourEdgeMat,false);
  for(const side of [-1,1])block(p.x+side*(p.w/2-.07),p.top+.075,p.z,.055,.055,p.d*.78,side<0?accent:parkourEdgeMat,false);
  if(i>0&&i<4)for(const side of [-1,1])block(p.x+side*(p.w/2-.08),p.top+.34,p.z,.12,.62,p.d*.72,parkourEdgeMat,false);
 }
 // A narrow transfer bridge is a recovery line; the raised route remains the faster line.
 block(0,4.45,c-.1,1.05,.3,5.2,parkourMat);
 block(0,4.62,c-.1,.12,.045,4.8,parkourEdgeMat,false);
 const target=steps[2],root=new THREE.Group();
 root.position.set(target.x,target.top+1.05,target.z);
 const core=new THREE.Mesh(new THREE.IcosahedronGeometry(.52,1),new THREE.MeshStandardMaterial({color:0x9af7ff,emissive:0x2aaccb,emissiveIntensity:2.2,metalness:.35,roughness:.22}));
 const ring=new THREE.Mesh(new THREE.TorusGeometry(.78,.055,8,28),new THREE.MeshBasicMaterial({color:0x3bc8e8}));
 ring.rotation.x=Math.PI/2;root.add(core,ring);
 const orbit=new THREE.Mesh(new THREE.TorusGeometry(1.02,.018,6,36),new THREE.MeshBasicMaterial({color:room.variant===1?0xff6b35:0x8beeff,transparent:true,opacity:.8}));
 orbit.rotation.set(.72,.25,.2);root.add(orbit);
 const beacon=new THREE.PointLight(0x48d8ff,7,9);root.add(beacon);scene.add(root);
 const roomIndex=Number(room.id.split('-').pop())-1;setCoreShown(root,false);
 roomObjectivePickups.push({root,roomIndex,baseY:target.top+1.05,unlocked:false,collected:false});
 // Optional side-lane cache: break the kinetic gate at speed to reach a bonus route.
 const side=(room.variant+roomIndex)%2===0?-1:1,cacheX=side*10.55;
 block(cacheX,.035,c-1.2,.1,.035,17,orangeMat,false);
 spawnKineticBarrier(cacheX,c-3.7);
 const cache=new THREE.Group();cache.position.set(cacheX,1.65,c-8.0);
 const cacheMat=new THREE.MeshStandardMaterial({color:0xffa34f,emissive:0x9a3b10,emissiveIntensity:1.7,metalness:.62,roughness:.24});
 const gem=new THREE.Mesh(new THREE.OctahedronGeometry(.38,1),cacheMat);cache.add(gem);
 const halo=new THREE.Mesh(new THREE.TorusGeometry(.62,.035,6,24),new THREE.MeshBasicMaterial({color:0xffc17a,transparent:true,opacity:.85}));halo.rotation.x=Math.PI/2;cache.add(halo);scene.add(cache);
 secretCachePickups.push({root:cache,roomIndex,value:2,collected:false});
}
function buildExpedition(seed:string){
 pendingExpeditionSpawns=[];expeditionSpawnCooldown=0;
 currentExpeditionSeed=seed;disposeEchoActor(echoGhost);disposeEchoActor(echoRelayGroup);echoGhost=null;echoRelayGroup=null;echoRelayActivated=false;echoPlayTime=0;echoElapsed=0;echoSampleAccumulator=0;echoSamples=[];
 clearPickups();clearShardPickups();clearRoomObjectives();clearEnemyProjectiles();clearKineticBarriers();launchPads.length=0;explosives.length=0;hazardTimer=0;hazardHitCooldown=0;hazardCycle=-1;hazardBeam.visible=false;
 for(const light of arenaLights)scene.remove(light);arenaLights.length=0;
 colliders.length=0;clear(world);clear(foes);enemies=[];
 expeditionLayout=generateIndustrialExpedition(seed);activatedRooms=new Set<number>([0]);
 const layout=expeditionLayout;
 block(0,-.5,-40,30,1,120,floorMat);
 block(-15.2,5.5,-40,.8,12,120,wallMat);block(15.2,5.5,-40,.8,12,120,wallMat);
 block(0,5.5,20,30,12,.8,wallMat);block(0,5.5,-100,30,12,.8,wallMat);
 // A continuous roof seals the playable facility so the player never sees an exterior void.
 block(0,11.85,-40,30,.7,120,darkMat);
 dressIndustrialSpace(30,120,-40,12);
 // The Foundry asset and its oversized surrounding structure are removed. Keep this route open and readable.
 for(const z of [-9,-35,-61,-87]){block(-10,5,z,10,10,.9,wallMat);block(10,5,z,10,10,.9,wallMat);block(0,10.2,z,10,.35,1.2,darkMat);addExpeditionDoor(Math.max(0,Math.round((-z-9)/26)),z);}
 for(const room of layout.rooms){
   block(0,10.7,room.centerZ,29,.35,room.depth,darkMat);
   block(0,10.92,room.centerZ,26,.07,.12,room.variant===1?blueMat:orangeMat,false);
   addParkourRoute(room);
   const lamp=new THREE.PointLight(room.variant===1?0x48d8ff:0xff7138,13,25);
   lamp.position.set(room.variant===1?-8:8,7,room.centerZ);world.add(lamp);arenaLights.push(lamp);
 }
  const beacon=new THREE.Group();beacon.position.set(layout.extraction.x,.08,layout.extraction.z);
 const base=new THREE.Mesh(new THREE.CylinderGeometry(1.8,2.2,.24,16),darkMat);base.position.y=.12;beacon.add(base);
 const ring=new THREE.Mesh(new THREE.TorusGeometry(1.45,.11,8,32),orangeMat);ring.rotation.x=Math.PI/2;ring.position.y=.42;beacon.add(ring);
 const column=new THREE.Mesh(new THREE.CylinderGeometry(.12,.32,5.8,10),new THREE.MeshBasicMaterial({color:0x48d8ff,transparent:true,opacity:.42}));column.position.y=3;beacon.add(column);
 world.add(beacon);
 const extractionLight=new THREE.PointLight(0x48d8ff,24,20);extractionLight.position.set(0,3,layout.extraction.z);scene.add(extractionLight);arenaLights.push(extractionLight);
 position.set(0,1.7,14);lastSafePosition.copy(position);fallStartY=position.y;velocity.set(0,0,0);airJumps=1;pulseCooldown=0;yaw=0;pitch=0;playerRig.position.set(position.x,position.y-1.7,position.z);playerRig.rotation.set(0,0,0);camera.position.set(0,renderer.xr.isPresenting?0:1.7,0);camera.rotation.set(pitch,yaw,0,'YXZ');echoSamples.push({t:0,x:position.x,y:position.y,z:position.z,yaw,pitch});
 hp=maxHp;grounded=true;wasGrounded=true;sliding=false;grapple=null;grappleCD=0;wallrun=0;coyote=.12;extracting=false;extractionProgress=0;
 for(const h of layout.rooms[0].hostiles)spawnAtClearPoint(h.kind,new THREE.Vector3(h.x,h.kind==='DRONE'?3:0,h.z),false,0);activatedRooms=new Set<number>([0]);
 $('#bossbar').classList.add('hidden');hud();updateObjective();
}
function updateExpedition(dt:number){
 if(!expeditionLayout)return;
 if(extractionIntroRemaining>0)extractionIntroRemaining=Math.max(0,extractionIntroRemaining-dt);
 objectiveRefreshTimer+=dt;
 echoElapsed+=dt;echoSampleAccumulator+=dt;while(echoSampleAccumulator>=ECHO_SAMPLE_INTERVAL&&echoSamples.length<ECHO_MAX_SAMPLES){echoSampleAccumulator-=ECHO_SAMPLE_INTERVAL;echoSamples.push({t:echoElapsed,x:position.x,y:position.y,z:position.z,yaw,pitch});}
 updateEchoPlayback(dt);
 if(extractionPromptCooldown>0)extractionPromptCooldown=Math.max(0,extractionPromptCooldown-dt);
 if(position.z>-9)expeditionRoom=0;else if(position.z>-35)expeditionRoom=1;else if(position.z>-61)expeditionRoom=2;else expeditionRoom=3;
 if(!activatedRooms.has(expeditionRoom)){activatedRooms.add(expeditionRoom);const room=expeditionLayout.rooms[expeditionRoom];for(const hostile of room.hostiles)pendingExpeditionSpawns.push({kind:hostile.kind,position:new THREE.Vector3(hostile.x,hostile.kind==='DRONE'?3:0,hostile.z),roomIndex:expeditionRoom});if(room.hostiles.length)note('SECURITY RESPONSE // INCOMING WAVE');}
 if(pendingExpeditionSpawns.length){expeditionSpawnCooldown-=dt;if(expeditionSpawnCooldown<=0){const next=pendingExpeditionSpawns.shift()!;spawnAtClearPoint(next.kind,next.position,next.kind==='ANCHOR'&&next.roomIndex===3,next.roomIndex);expeditionSpawnCooldown=.28;}}
 for(const door of expeditionDoors){if(!door.open)continue;door.progress=Math.min(1,door.progress+dt*1.35);const slide=door.progress*5.4;door.left.position.x=-2.525-slide;door.right.position.x=2.525+slide;}
 for(const item of roomObjectivePickups){
   if(item.collected)continue;
   const roomAlive=enemies.some(e=>e.alive&&e.roomIndex===item.roomIndex),roomQueued=pendingExpeditionSpawns.some(p=>p.roomIndex===item.roomIndex);
   if(!item.unlocked&&activatedRooms.has(item.roomIndex)&&!roomAlive&&!roomQueued){item.unlocked=true;setCoreShown(item.root,true);score+=180;note('ROOM '+(item.roomIndex+1)+' CLEAR // CORE RELEASED');sound(640,.16,'sine',.045);}
   if(!item.unlocked)continue;
   item.root.rotation.y+=dt*1.4;item.root.position.y=item.baseY+Math.sin(performance.now()*.0025+item.roomIndex)*.14;if(item.root.position.distanceTo(position)<1.85){item.collected=true;setCoreShown(item.root,false);expeditionUnbanked+=1;score+=350;ability=Math.min(100,ability+30);const door=expeditionDoors.find(d=>d.roomIndex===item.roomIndex);if(door&&!door.open){door.open=true;colliders.splice(colliders.indexOf(door.leftCollider),1);colliders.splice(colliders.indexOf(door.rightCollider),1);}note(item.roomIndex===3?'VAULT CORE // +1 DATA // +30 OVERDRIVE':'CORE SECURED // +1 DATA // +30 OVERDRIVE');sound(880,.2,'sine',.06);hud();}}
 for(const cache of secretCachePickups){if(cache.collected)continue;cache.root.rotation.y+=dt*1.6;cache.root.children[0].rotation.x+=dt*.8;cache.root.position.y=1.65+Math.sin(performance.now()*.002+cache.roomIndex)*.13;if(cache.root.position.distanceTo(position)<1.85){cache.collected=true;cache.root.visible=false;secretCacheFound=true;expeditionUnbanked+=cache.value;score+=500;ability=Math.min(100,ability+20);registerFlowTrick('SECRET SIGNAL',90);note('SECRET SIGNAL // +'+cache.value+' DATA');sound(1040,.2,'sine',.065);}}
  const beaconDistance=Math.hypot(position.x-expeditionLayout.extraction.x,position.z-expeditionLayout.extraction.z);
  const finalCore=roomObjectivePickups.find(p=>p.roomIndex===3),extractHeld=renderer.xr.isPresenting?beaconDistance<=3.6:keys.has('KeyE');if(!extracting&&extractHeld&&beaconDistance<=3.6&&finalCore?.collected){extracting=true;extractionProgress=0;note(renderer.xr.isPresenting?'EXTRACTION // HOLD POSITION':'HOLD E // SECURING EXTRACTION');}
  if(extracting){if((!renderer.xr.isPresenting&&!keys.has('KeyE'))||beaconDistance>3.6){extracting=false;extractionProgress=0;note('EXTRACTION CANCELLED // STAY INSIDE THE BEACON');}else{extractionProgress+=dt;if(extractionProgress>=1.35)completeExtraction();}}
 if(objectiveRefreshTimer>=.08){objectiveRefreshTimer=0;updateObjective();}
}
function attemptExtraction(){
 if(!expeditionLayout||mode!=='expedition')return;
 const distanceToBeacon=Math.hypot(position.x-expeditionLayout.extraction.x,position.z-expeditionLayout.extraction.z);
 if(distanceToBeacon>3.6){note('MOVE INTO THE EXTRACTION BEACON');return;}
 if(!roomObjectivePickups.find(p=>p.roomIndex===3)?.collected){note('VAULT CORE REQUIRED // CLIMB THE ROOM ROUTE');return;}
 if(extracting)return;
 extracting=true;extractionProgress=0;note('HOLD E // SECURING EXTRACTION');
}
function completeExtraction(){
 if(!expeditionLayout||mode!=='expedition')return;
 extracting=false;
 if(echoSamples.length<ECHO_MAX_SAMPLES&&(!echoSamples.length||echoSamples[echoSamples.length-1].t<echoElapsed-.025))echoSamples.push({t:echoElapsed,x:position.x,y:position.y,z:position.z,yaw,pitch});
 const recording=saveEcho({version:1,seed:currentExpeditionSeed,duration:echoElapsed,createdAt:Date.now(),samples:echoSamples});if(recording)previousEcho=recording;
 const recovered=expeditionUnbanked;
 const isNewTimeRecord=expeditionRecord.bestTime<=0||echoElapsed<expeditionRecord.bestTime;
 expeditionRecord={bestTime:isNewTimeRecord?echoElapsed:expeditionRecord.bestTime,bestScore:Math.max(expeditionRecord.bestScore,Math.floor(score)),clears:expeditionRecord.clears+1};
 try{localStorage.setItem(expeditionRecordKey,JSON.stringify(expeditionRecord));}catch{}
 let dailyResult='';if(dailyRun){const seed=getDailySeed(),previous=dailyRecords[seed]||{bestTime:Number.POSITIVE_INFINITY,bestData:0,clears:0};const bestTime=Math.min(previous.bestTime,echoElapsed);dailyRecords[seed]={bestTime,bestData:Math.max(previous.bestData,recovered),clears:previous.clears+1};try{localStorage.setItem(dailyRecordsKey,JSON.stringify(dailyRecords));}catch{}const dailyLabel=document.querySelector<HTMLElement>('[data-action="daily"] small');if(dailyLabel)dailyLabel.textContent=seed+' · PB '+bestTime.toFixed(1)+'s';dailyResult=' DAILY FRACTURE // BEST '+bestTime.toFixed(1)+'s · '+dailyRecords[seed].bestData+' DATA · '+dailyRecords[seed].clears+' CLEARS';}
 career=updateCareer(career,draft=>{
   draft.successfulExtractions+=1;draft.dataShards+=recovered;draft.researchPoints+=recovered;draft.achievements['first-extraction']=1;if(draft.dataShards>=10)draft.achievements['data-collector']=1;if(echoRelayActivated)draft.achievements['echo-synchronized']=1;if(dailyRun)draft.achievements['daily-fracture']=1;if(kills===0)draft.achievements['ghost-runner']=1;if(draft.bestSpeed>=16)if(Math.max(draft.bestSpeed,bestSpeed)>=16)draft.achievements['speed-demon']=1;if(secretCacheFound)draft.achievements['hidden-signal']=1;
   draft.totalSectors=Math.max(draft.totalSectors,expeditionRoom+1);draft.totalKills+=kills;draft.totalDistance+=Math.floor(distance);
   draft.bestScore=Math.max(draft.bestScore,Math.floor(score));draft.bestFlow=Math.max(draft.bestFlow,bestCombo);draft.bestSpeed=Math.max(draft.bestSpeed,bestSpeed);
 });
 $('#extract-summary').textContent='You secured '+recovered+' data shards and '+recovered+' research points. Unbanked expedition data is now permanent.'+dailyResult;
 $('#extract-shards').textContent=recovered.toString();$('#extract-rooms').textContent=(expeditionRoom+1)+' / 4';$('#extract-kills').textContent=kills.toString();$('#extract-score').textContent=Math.floor(score).toLocaleString();$('#extract-time').textContent=echoElapsed.toFixed(1)+'s';$('#extract-best').textContent=(isNewTimeRecord?'NEW PB · ':'')+expeditionRecord.bestTime.toFixed(1)+'s';
 ui('extracted');sound(920,.3,'sine',.07);
}
const RESEARCH_MODULES=[
 {id:'salvage-router',name:'SALVAGE ROUTER',cost:6,description:'+1 extra data for every shard recovered.'},
 {id:'air-control',name:'VECTOR CONTROL',cost:8,description:'+15% air-strafe acceleration for tighter midair corrections.'},
 {id:'kinetic-capacitor',name:'KINETIC CAPACITOR',cost:9,description:'+20% ability regeneration during expeditions.'},
 {id:'impact-lining',name:'IMPACT LINING',cost:10,description:'Reduce the first hit you take in each expedition by 35%.'},
 {id:'echo-amplifier',name:'ECHO AMPLIFIER',cost:12,description:'Echo relays award +4 data instead of +2.'},
] as const;
const ACHIEVEMENTS=[
 {id:'first-extraction',name:'FIRST SIGNAL',description:'Complete your first extraction.'},
 {id:'data-collector',name:'DATA HOARDER',description:'Bank at least 10 data shards.'},
 {id:'echo-synchronized',name:'SECOND SELF',description:'Synchronize an Echo relay.'},
 {id:'daily-fracture',name:'DAILY BREACH',description:'Extract from a Daily Fracture.'},
 {id:'ghost-runner',name:'GHOST RUNNER',description:'Extract without eliminating a hostile.'},
 {id:'speed-demon',name:'REDLINE',description:'Reach 16 m/s in an expedition.'},
 {id:'hidden-signal',name:'OFF THE GRID',description:'Find the hidden cache on the final-room catwalk.'},
 {id:'kinetic-breach',name:'BREAK THE SIM',description:'Shatter a kinetic gate with a high-speed impact.'},
 {id:'anchor-breaker',name:'GRAVITY IS OPTIONAL',description:'Destroy an Anchor unit in an expedition.'},
 {id:'first-trial',name:'TIME ATTACK',description:'Complete your first movement trial.'},
 {id:'gold-trial',name:'GHOST BEATER',description:'Earn gold or platinum in the movement trial.'},
] as const;
function renderResearch(){
 $('#research-shards').textContent=career.dataShards.toString();$('#research-points').textContent=career.researchPoints.toString();$('#research-regions').textContent=career.unlockedRegions.length.toString();$('#research-modules').textContent=career.unlockedModules.length.toString();
 $('#research-modules-list').innerHTML=RESEARCH_MODULES.map(module=>{const owned=career.unlockedModules.includes(module.id),affordable=career.researchPoints>=module.cost;return '<article class="research-module"><div><b>'+module.name+'</b><p>'+module.description+'</p></div><button data-module-purchase="'+module.id+'" '+(owned?'disabled':'')+'>'+(owned?'INSTALLED':affordable?'INSTALL · '+module.cost+' RP':'LOCKED · '+module.cost+' RP')+'</button></article>';}).join('');
}
function purchaseResearchModule(id:string){const module=RESEARCH_MODULES.find(item=>item.id===id);if(!module)return;if(career.unlockedModules.includes(id)){note('MODULE ALREADY INSTALLED');return;}if(career.researchPoints<module.cost){note('INSUFFICIENT RESEARCH // NEED '+module.cost+' RP');return;}career=updateCareer(career,draft=>{draft.researchPoints-=module.cost;draft.unlockedModules.push(id);});note(module.name+' // INSTALLED');renderResearch();}
function renderArchive(){
 const rows=[['EXPEDITIONS',career.expeditions],['SUCCESSFUL EXTRACTIONS',career.successfulExtractions],['FAILED EXPEDITIONS',career.failedExpeditions],['BANKED DATA',career.dataShards],['RESEARCH POINTS',career.researchPoints],['LEGACY RUNS',career.legacyRuns],['BEST SECTOR',career.totalSectors],['BEST SCORE',career.bestScore.toLocaleString()],['TOTAL ELIMINATIONS',career.totalKills.toLocaleString()],['TRAVELLED',formatCareerDistance(career.totalDistance)],['BEST FLOW','x'+career.bestFlow.toFixed(1)],['TOP SPEED',career.bestSpeed.toFixed(1)+' m/s'],['BOSSES',career.bossesDefeated],['TRIAL PERSONAL BEST',trialBestTime?trialBestTime.toFixed(2)+'s':'—']];
 $('#archive-grid').innerHTML=rows.map(([k,v])=>'<div class="stat"><small>'+k+'</small><b>'+v+'</b></div>').join('');
 const count=ACHIEVEMENTS.filter(item=>(career.achievements[item.id]||0)>0).length;$('#archive-summary').textContent=count+' / '+ACHIEVEMENTS.length+' milestones unlocked. Your latest successful Echo is '+(previousEcho?'saved locally and ready to replay.':'not recorded yet. Complete an extraction to create one.');
 $('#archive-achievements').innerHTML=ACHIEVEMENTS.map(item=>{const unlocked=(career.achievements[item.id]||0)>0;return '<div class="achievement '+(unlocked?'unlocked':'')+'"><b>'+(unlocked?'◆ ':'◇ ')+item.name+'</b><span>'+item.description+'</span></div>';}).join('');
}
const gauntletAbility:GauntletAbilityState={dashCooldown:0,energy:0,dashCost:FEEL.airDashAbilityCost,vr:false};
const gauntletHudText:GauntletHudText={title:'',copy:'',ability:'',targetLabel:'',targetX:0,targetZ:0,hint:''},hudViewDir=new THREE.Vector3();
function refreshFastHud(){const speed=Math.hypot(velocity.x,velocity.z);$('#speed').textContent=Math.round(speed).toString();
 const stage=speedStage(speed);if(stage!==speedStageNow){const up=stage>speedStageNow;speedStageNow=stage;document.body.dataset.speedStage=String(stage);$('#speed-stage').textContent=SPEED_STAGES[stage].name;if(up&&stage>=2)sound(380+stage*150,.12,'sine',.04);if(up&&stage===SPEED_STAGES.length-1)note('FLOWSTATE // '+Math.round(speed)+' M/S');}
 const shown=Math.round(speed);if(shown!==shownSpeed){shownSpeed=shown;$('#speed-fill').style.transform='scaleX('+Math.min(1,speed/(SPEED_STAGES[SPEED_STAGES.length-1].min*1.4)).toFixed(3)+')';$('#sprint-state').textContent=(sprintOn?'SPRINT ON':'SPRINT OFF')+' · '+(renderer.xr.isPresenting?'L-STICK':'SHIFT');}if(!(mode==='trial'&&gauntletRun))$('#ability').textContent=mode==='expedition'?'CLIMB TO THE CYAN CORE':'COMBAT READY';}
function updateObjective(){
 const alive=enemies.filter(e=>e.alive).length,total=enemies.length,cleared=total-alive;
 if(mode==='trial'&&gauntletRun&&(gauntlet||race)){gauntletAbility.dashCooldown=airDashCooldown;gauntletAbility.energy=ability;gauntletAbility.vr=renderer.xr.isPresenting;const text=race?raceHud(race,Math.hypot(velocity.x,velocity.z),gauntletAbility,gauntletHudText):gauntletHud(gauntlet!,Math.hypot(velocity.x,velocity.z),position.z,gauntletAbility,gauntletHudText);stage=race?raceSection(race)+1:gauntletSectionIndex(gauntlet!,position.z)+1;if(race){const bar=raceBar(race,raceBarState);$('#race-place').textContent=bar.place;$('#race-place').classList.toggle('behind',bar.place==='2ND');$('#race-you').style.left=(bar.you*100).toFixed(1)+'%';$('#race-rival').style.left=(bar.rival*100).toFixed(1)+'%';$('#race-meta').textContent=bar.meta;const rh=$('#race-hud');if(rh.dataset.cue!==bar.cue)rh.dataset.cue=bar.cue;const count=$('#race-count');count.textContent=bar.count;count.classList.toggle('hidden',!bar.count);count.classList.toggle('small',bar.count.length>3);const goal=$('#race-goal');if(goal.textContent!==bar.goal)goal.textContent=bar.goal;goal.classList.toggle('hidden',!bar.goal);if(goal.dataset.sub!==bar.sub)goal.dataset.sub=bar.sub;const inFight=!!race.fight,rv=bar.reveal,re=$('#reveal'),on=!!rv.line;$('#hud').classList.toggle('reveal',on);document.body.classList.toggle('in-reveal',on);re.classList.toggle('hidden',!on);if(on){const key=rv.clip+rv.line;if(re.dataset.key!==key){re.dataset.key=key;re.classList.toggle('final',rv.final);re.querySelector('b')!.textContent=rv.line;re.querySelector('span')!.textContent=rv.clip+' · ANY KEY SKIPS';}}rh.classList.toggle('hidden',inFight);$('#hud').classList.toggle('fight',inFight);document.body.classList.toggle('in-fight',inFight);const fp=$('#fight-panel'),st=bar.star;fp.classList.toggle('hidden',!st.on);if(st.on){const fl=$('#fight-line');if(fl.textContent!==st.line)fl.textContent=st.line;$('#fight-bar').classList.toggle('hidden',!st.bar);$('#fight-fill').style.transform='scaleX('+st.fill.toFixed(3)+')';$('#fight-rival').classList.toggle('hidden',st.rival<0);const rf=$('#fight-rival-fill'),rt='scaleX('+Math.max(0,st.rival).toFixed(3)+')';if(rf.style.transform!==rt)rf.style.transform=rt;if(fp.dataset.cue!==st.cue)fp.dataset.cue=st.cue;}const hv=$('#heat-vignette'),ho=(bar.heat*.9).toFixed(2);if(hv.style.opacity!==ho)hv.style.opacity=ho;const fa=$('#fight-alarm');if(fa.textContent!==bar.alarm)fa.textContent=bar.alarm;fa.classList.toggle('hidden',!bar.alarm);const pt=race.fight?.dummy&&!race.fight.howTo&&dashFlash>0&&!bar.card&&(playerDashLock>0||dashFlashText.startsWith('HIT LOCK'))?dashFlashText:bar.prompt,pr=$('#arena-prompt');if(pr.textContent!==pt)pr.textContent=pt;pr.classList.toggle('hidden',!pt);pr.classList.toggle('hot',bar.promptHot||(dashFlash>0&&pt===dashFlashText));const ap=$('#arena-pulse');ap.classList.toggle('hidden',!race.fight);if(race.fight){const jam=race.fight.jammed[0],cd=race.fight.player.pulseCd,ps=jam?'locked':cd>0?'cooling':'ready',px=jam?'JAMMED':cd>0?cd.toFixed(1)+'s':'READY';if(ap.dataset.state!==ps)ap.dataset.state=ps;const pe=ap.querySelector('span')!;if(pe.textContent!==px)pe.textContent=px;ap.style.setProperty('--fill',(100*(1-cd/PULSE.cooldown)).toFixed(0)+'%');}const ad=$('#arena-dash');ad.classList.toggle('hidden',!race.fight);if(race.fight){const jam=race.fight.jammed[0],st=jam||playerDashLock>0?'locked':airDashCooldown>0?'cooling':'ready';if(ad.dataset.state!==st)ad.dataset.state=st;ad.classList.toggle('flash',dashFlash>0&&st==='locked');const dt2=jam?'JAMMED':playerDashLock>0?'LOCKED '+playerDashLock.toFixed(1)+'s':airDashCooldown>0?'…':'READY';const sp=ad.querySelector('span')!;if(sp.textContent!==dt2)sp.textContent=dt2;}const ag=$('#arena-gear'),gr=bar.gear;ag.classList.toggle('hidden',!gr.name);if(gr.name){const gs=gr.cd>0&&!gr.hot?'cooling':'ready',gx=gr.hot?'BLOW IT UP':gr.cd>0?Math.ceil(gr.cd)+'s':'READY';if(ag.dataset.state!==gs)ag.dataset.state=gs;const gb=ag.querySelector('b')!,gt=ag.querySelector('span')!;if(gb.textContent!==gr.name)gb.textContent=gr.name;if(gt.textContent!==gx)gt.textContent=gx;ag.style.setProperty('--fill',(100*(1-Math.min(1,gr.cd/gr.recharge))).toFixed(0)+'%');}const su=$('#setup-panel'),sv=bar.setup;su.classList.toggle('hidden',!sv.on);if(sv.on){const sk=sv.title+'|'+sv.picked+'|'+sv.cards[0]?.name;if(su.dataset.key!==sk){su.dataset.key=sk;su.classList.toggle('rival',sv.rival);su.innerHTML='<b>'+sv.title+'</b><div class="setup-cards">'+sv.cards.map((c,i)=>'<div class="setup-card'+(i===sv.picked?' picked':'')+'">'+(sv.rival?'':'<kbd>'+(i+1)+'</kbd>')+'<strong>'+c.name+'</strong><small>'+c.line+'</small></div>').join('')+'</div><em></em>';}const se=su.querySelector('em')!;const st2=sv.sub||sv.time;if(se.textContent!==st2)se.textContent=st2;}$('#arena-card').classList.toggle('hidden',!bar.card);}$('#objective-title').textContent=text.title;$('#objective-copy').textContent=text.copy;$('#ability').textContent=text.ability;
  // Next-gate compass reuses the expedition tracker widget: arrow, distance, section hint.
  camera.getWorldDirection(hudViewDir);const heading=Math.atan2(-hudViewDir.x,-hudViewDir.z),dx=text.targetX-position.x,dz=text.targetZ-position.z;let relative=Math.atan2(dx,-dz)-heading;while(relative>Math.PI)relative-=Math.PI*2;while(relative< -Math.PI)relative+=Math.PI*2;
  if(race?.fight){$('#extract-tracker').classList.add('hidden');const f=race.fight,m=f.missions?.[0],on=!!m&&f.state==='fight'&&f.occupied[m.real]&&!(f.howTo&&f.howTo.step>0),ar=$('#fight-arrow'),ds=$('#fight-distance'),at=on?'★':'▲',dv=on?'FILLING':Math.round(Math.hypot(dx,dz))+' M';if(ar.textContent!==at)ar.textContent=at;ar.style.transform=on?'none':'rotate('+relative+'rad)';if(ds.textContent!==dv)ds.textContent=dv;return;}
  const tracker=$('#extract-tracker');tracker.classList.remove('hidden','extract-near','extracting');tracker.querySelector('.extract-kicker')!.textContent=text.targetLabel;$('#extract-arrow').style.transform='rotate('+relative+'rad)';$('#extract-distance').textContent=Math.round(Math.hypot(dx,dz))+' M';$('#extract-instruction').textContent=text.hint;$('#extract-progress').style.width='0%';$('#extract-tutorial').classList.add('hidden');return;}
 if(mode==='trial'){$('#extract-tracker').classList.add('hidden');{$('#objective-title').textContent='ECHO TIME TRIAL // CHECKPOINT '+Math.min(3,trialCheckpoint+1)+' / 3';$('#objective-copy').textContent='TIME '+trialTime.toFixed(1)+'s · '+(trialCheckpoint<3?'REACH CHECKPOINT '+(trialCheckpoint+1):'REACH THE FINISH GATE');}return;}
 if(mode==='expedition'&&expeditionLayout){$('#extract-tracker').querySelector('.extract-kicker')!.textContent='ROOM '+(expeditionRoom+1)+' / 4';$('#extract-tutorial').classList.toggle('hidden',extractionIntroRemaining<=0||extracting);const core=roomObjectivePickups.find(p=>p.roomIndex===expeditionRoom&&!p.collected);const roomRemaining=enemies.filter(e=>e.alive&&e.roomIndex===expeditionRoom).length+pendingExpeditionSpawns.filter(p=>p.roomIndex===expeditionRoom).length;const target=core?core.root.position:new THREE.Vector3(expeditionLayout.extraction.x,1.7,expeditionLayout.extraction.z);const targetDistance=Math.hypot(position.x-target.x,position.z-target.z);const extractionDistance=Math.hypot(position.x-expeditionLayout.extraction.x,position.z-expeditionLayout.extraction.z);$('#objective-title').textContent=extracting?'EXTRACTION IN PROGRESS':core&&!core.unlocked?'SECURITY LOCK // CLEAR ROOM':core?'ROOM CLEAR // REACH THE CORE':'BULKHEAD OPEN // ADVANCE';$('#objective-copy').textContent=extracting?'Keep holding E until the bar fills.':core&&!core.unlocked?'Break the encounter. '+roomRemaining+' hostiles remaining.':core?'Take the elevated route to secure the core.':'The route is clear. Move through the open bulkhead.';
  const dx=target.x-position.x,dz=target.z-position.z,targetAngle=Math.atan2(dx,-dz);let relative=targetAngle-yaw;while(relative>Math.PI)relative-=Math.PI*2;while(relative< -Math.PI)relative+=Math.PI*2;
  $('#extract-arrow').style.transform='rotate('+relative+'rad)';$('#extract-distance').textContent=targetDistance.toFixed(1)+' M';$('#extract-instruction').textContent=extracting?'HOLD E // BANKING DATA '+Math.min(100,Math.round(extractionProgress/1.35*100))+'%':core&&!core.unlocked?'CLEAR HOSTILES // '+roomRemaining+' REMAINING':core?'CLIMB // SECURE THE CYAN CORE':extractionDistance<=3.6?'HOLD E TO EXTRACT // STAY IN THE BEACON':'FOLLOW THE ARROW TO THE CYAN BEACON';$('#extract-progress').style.width=(extracting?Math.min(100,extractionProgress/1.35*100):0)+'%';$('#extract-tracker').classList.remove('hidden');$('#extract-tracker').classList.toggle('extract-near',targetDistance<=3.6);$('#extract-tracker').classList.toggle('extracting',extracting);return;}
 $('#extract-tracker').classList.add('hidden');
 $('#objective-title').textContent=mode==='training'?'MOVEMENT TRAINING':dailyRun?'DAILY CONTRACT // '+dailyContracts[dailyModifier].split(' // ')[0]:stage%4===0?'HAZARD SECTOR // OVERLOAD SWEEP':'SECTOR '+String(stage).padStart(2,'0')+' OBJECTIVE';
 $('#objective-copy').textContent=mode==='training'?'Practice movement. No enemies here.':(alive===0?'SECTOR CLEAR — NEXT SECTOR INCOMING':cleared+'/'+total+' CLEARED · '+alive+' HOSTILES REMAINING'+(stage%4===0?' · JUMP THE SWEEP':''))+(dailyRun?' · '+dailyContracts[dailyModifier].split(' // ')[1]:'');
}
function clearTrialCourse(){if(trialCourse){trialCourse.parent?.remove(trialCourse);trialCourse.traverse(o=>{if(o instanceof THREE.Mesh){o.geometry.dispose();const mats=Array.isArray(o.material)?o.material:[o.material];mats.forEach(m=>m.dispose());}});trialCourse=null;}if(gauntlet){disposeGauntletRun(gauntlet,gauntletHost);gauntlet=null;inrunControls.innerHTML=DEFAULT_CONTROLS;viewModel.visible=true;$('#hud').classList.remove('gauntlet');}cine=null;if(race){disposeRaceRun(race,gauntletHost);race=null;$('#hud').classList.remove('reveal');document.body.classList.remove('in-reveal');$('#reveal').classList.add('hidden');$('#race-hud').classList.add('hidden');$('#hud').classList.remove('fight');document.body.classList.remove('in-fight');$('#fight-panel').classList.add('hidden');$('#heat-vignette').style.opacity='0';$('#fight-alarm').classList.add('hidden');$('#setup-panel').classList.add('hidden');$('#arena-gear').classList.add('hidden');$('#race-count').classList.add('hidden');$('#race-goal').classList.add('hidden');inrunControls.innerHTML=DEFAULT_CONTROLS;viewModel.visible=true;$('#hud').classList.remove('gauntlet');}gauntletRun=false;raceRun=false;resultLabels(false);}
function startTrial(){gauntletRun=false;$('#trial-route').textContent='INDUSTRIAL';lastRunWasTrial=true;lastRunWasExpedition=false;trainingRun=false;dailyRun=false;dailySession=false;trialStarted=false;trialSplits=[];trialHudLast=0;sectorClearStarted=false;sectorClearDelay=0;hitstopRemaining=0;slowMotionRemaining=0;hurtIFrames=0;grappleCD=0;airDashCooldown=0;overdrive=0;stage=1;score=0;kills=0;maxHp=100;hp=100;damageBoost=1;fireRateBoost=1;abilityRegen=8;combo=1;bestCombo=1;comboTime=0;flowChainCount=0;flowChainTimer=0;flowSustainTimer=0;distance=0;bestSpeed=0;ability=100;reloadTime=0;reloadWeapon=null;mag={ARC:12,BREACH:6,RAIL:4};reserve={ARC:120,BREACH:48,RAIL:32};trialTime=0;trialCheckpoint=0;clearTrialCourse();mode='trial';buildExpedition(getDailySeed()+'-INDUSTRIAL');
 // Time Attack is a pure movement course: remove combat and unlock every bulkhead.
 for(const enemy of enemies){foes.remove(enemy.root);disposeEnemy(enemy);}enemies=[];clearEnemyProjectiles();clearPickups();
 for(const door of expeditionDoors){const li=colliders.indexOf(door.leftCollider);if(li>=0)colliders.splice(li,1);const ri=colliders.indexOf(door.rightCollider);if(ri>=0)colliders.splice(ri,1);door.left.position.x=-8.2;door.right.position.x=8.2;door.open=true;}
 expeditionDoors=[];clearRoomObjectives();clearKineticBarriers();pendingExpeditionSpawns=[];
 trialCourse=new THREE.Group();for(let i=0;i<TRIAL_CHECKPOINTS.length;i++){const z=TRIAL_CHECKPOINTS[i],ring=new THREE.Mesh(new THREE.TorusGeometry(2.25,.11,8,32),new THREE.MeshBasicMaterial({color:0x48d8ff,transparent:true,opacity:.95}));ring.position.set(0,2.2,z);trialCourse.add(ring);const gateMat=new THREE.MeshBasicMaterial({color:0x48d8ff,transparent:true,opacity:.75});const crossbar=new THREE.Mesh(new THREE.BoxGeometry(6.2,.12,.18),gateMat);crossbar.position.set(0,4.35,z);trialCourse.add(crossbar);for(const side of [-1,1]){const post=new THREE.Mesh(new THREE.BoxGeometry(.14,4.3,.18),gateMat);post.position.set(side*3.05,2.15,z);trialCourse.add(post);}}const finishMat=new THREE.MeshBasicMaterial({color:0xff8c4c,transparent:true,opacity:.95});const finish=new THREE.Mesh(new THREE.TorusGeometry(3,.13,8,36),finishMat);finish.position.set(0,2.4,TRIAL_FINISH_Z);trialCourse.add(finish);const finishBar=new THREE.Mesh(new THREE.BoxGeometry(6.4,.14,.2),finishMat);finishBar.position.set(0,5.45,TRIAL_FINISH_Z);trialCourse.add(finishBar);for(const side of [-1,1]){const post=new THREE.Mesh(new THREE.BoxGeometry(.16,5.6,.2),finishMat);post.position.set(side*3.1,2.65,TRIAL_FINISH_Z);trialCourse.add(post);}scene.add(trialCourse);trialPreviousPosition.copy(position);trialBestSplits=loadTrialSplits();$('#trial-best').textContent=trialBestTime>0?trialBestTime.toFixed(2)+'s':'—';ui('trial');note('TIME TRIAL // PASS ALL THREE GATES // BEAT YOUR ECHO');updateObjective();}
const startInputKeys=['KeyW','KeyA','KeyS','KeyD','Space'] as const;
const inrunControls=document.querySelector<HTMLElement>('.inrun-controls')!,DEFAULT_CONTROLS=inrunControls.innerHTML;
const GAUNTLET_CONTROLS='<b>GAUNTLET · REACH THE FINISH ARCH</b><span>WASD move · hold Shift sprint · tap Shift at speed to slide</span><span>Space jump · Space again in the air = air jump · C air dash</span><span>Quest: L-stick click sprint · L-trigger jump · R-grip dash · L-grip pause</span>';
const SHOWDOWN_CONTROLS='<b>SHOWDOWN · RACE, THEN STAND ON YOUR STAR TO WIN</b><span>WASD move · Shift sprint toggle · E or right click slide · Space jump, again in the air · C air dash</span><span>Arena: Q or left click kinetic pulse · C in the air into the rival = dash hit · slide into them at speed = slide-tackle</span>';
const gauntletHost:GauntletHost={
 get position(){return position;},get velocity(){return velocity;},get scene(){return scene;},get world(){return world;},get colliders(){return colliders;},get ramps(){return rampSurfaces;},get renderer(){return renderer;},
 isVR:()=>renderer.xr.isPresenting,
 getYaw:()=>yaw,
 hasStartInput:()=>(rematch&&!(rematch=false))||document.pointerLockElement===canvas||startInputKeys.some(key=>keys.has(key)),
 isGrounded:()=>grounded,
 placePlayer(p,facing){position.copy(p);velocity.set(0,0,0);lastSafePosition.copy(position);playerRig.position.set(position.x,position.y-1.7,position.z);grounded=true;wasGrounded=true;coyote=FEEL.coyoteTime;airJumps=1;sliding=false;slideTime=0;slideCooldown=0;slideNeedsRelease=false;slideJumpCarry=0;airDashCarry=0;grapple=null;landGrace=0;landAwarded=true;airTime=0;pressAge=9;rampGrade=0;yaw=facing;pitch=-0.035;
  // In VR the headset owns view yaw: rotate the rig so the player faces the course.
  if(renderer.xr.isPresenting){const e=new THREE.Euler().setFromQuaternion(camera.quaternion,'YXZ');playerRig.rotation.y=facing-e.y;}},
 launch(vx,vy,vz){velocity.set(vx,vy,vz);grounded=false;coyote=0;airJumps=1;sliding=false;grapple=null;},
 get pads(){return racePads;},
 shake(a){if(!renderer.xr.isPresenting)shakeAmp=Math.max(shakeAmp,a);},
 note,sound,
 showResult(r){$('#trial-medal').textContent=r.title;$('#trial-time').textContent=r.time;$('#trial-best').textContent=r.best;$('#trial-result-copy').textContent=r.copy;$('#trial-splits').innerHTML=r.splitsHtml;ui('trial-result');sound(880,.28,'sine',.07);},
};
function startGauntlet(){
 clearTrialCourse();lastRunWasTrial=true;lastRunWasExpedition=false;lastRunWasDailyExpedition=false;
 trainingRun=false;dailyRun=false;dailySession=false;trialStarted=false;trialSplits=[];trialHudLast=0;trialTime=0;trialCheckpoint=0;
 sectorClearStarted=false;sectorClearDelay=0;hitstopRemaining=0;slowMotionRemaining=0;hurtIFrames=0;grappleCD=0;airDashCooldown=0;overdrive=0;
 stage=1;score=0;kills=0;maxHp=100;hp=100;damageBoost=1;fireRateBoost=1;abilityRegen=8;combo=1;bestCombo=1;comboTime=0;flowChainCount=0;flowChainTimer=0;flowSustainTimer=0;distance=0;bestSpeed=0;ability=100;reloadTime=0;reloadWeapon=null;
 mag={ARC:12,BREACH:6,RAIL:4};reserve={ARC:120,BREACH:48,RAIL:32};
 clearEnemyProjectiles();clearPickups();clearRoomObjectives();clearKineticBarriers();
 for(const enemy of enemies){foes.remove(enemy.root);disposeEnemy(enemy);}enemies=[];
 for(const child of [...world.children]){world.remove(child);child.traverse(o=>{if(o instanceof THREE.Mesh){o.geometry.dispose();const mats=Array.isArray(o.material)?o.material:[o.material];mats.forEach(m=>m.dispose());}});}
 colliders.length=0;
 gauntlet=startGauntletRun(gauntletHost);
 inrunControls.innerHTML=GAUNTLET_CONTROLS;viewModel.visible=false;$('#hud').classList.add('gauntlet');
 $('#trial-medal').textContent='THE GAUNTLET.';$('#trial-result-copy').textContent='Four gates. Five sections. Cyan is the route, orange is the risk.';
 $('#trial-route').textContent='GAUNTLET';$('#trial-best').textContent=gauntlet.bestTime>0?gauntlet.bestTime.toFixed(2)+'s':'—';mode='trial';gauntletRun=true;ui('trial');note('PASS 4 CYAN GATES // REACH THE FINISH ARCH // CYAN = SAFE · ORANGE = FAST');updateObjective();
}
// Showdown, Phase 1: The Run. Same reset as the Gauntlet, then the mirrored race against a bot.
// The reveal's camera (null = the player's own eyes).
// Phase 6: online 1v1. Time never bends in a live online fight: slow motion would only slow the one who sees it.
const online=new Online(),liveOnline=()=>!!race?.fight?.net&&race.fight.state!=='done';
online.onStart=()=>{arenaKind='';startShowdown(online.match);relock();rematch=false;};
online.onChange=()=>{
 const s=online.state,on=(a:string,show:boolean)=>document.querySelector(`#online [data-action="${a}"]`)!.classList.toggle('hidden',!show),me=online.ready[0];
 // They got in while you were elsewhere (a bot game, the menu): come and play.
 if(s==='connected'&&!online.playing&&!online.match!.round&&mode!=='online'){clearTrialCourse();ui('online');sound(880,.3,'sine',.07);}
 $('#online-title').textContent=s==='connected'?'THEY ARE HERE.':s==='waiting'?'SEND THEM THIS.':s==='opening'||s==='joining'?'CONNECTING…':s==='failed'?'NO LUCK.':'PLAY A FRIEND.';
 $('#online-text').textContent=s==='connected'?(me?'Waiting for them to press PLAY.':online.ready[1]?'They are ready.':'Press PLAY when you are ready.'):s==='waiting'?(/^(localhost|127\.|\[::1)/.test(location.hostname)?'You opened the game on localhost, so this only works on this computer. Open it from its network address to invite someone else.':'Keep this page open. You both press PLAY when they join.'):s==='failed'||online.error?online.error+'.':s==='opening'||s==='joining'?'':'Invite someone, or type the code they sent you.';
 const code=$('#online-code');code.textContent=online.code;code.classList.toggle('hidden',s!=='waiting');
 $('#online-join').classList.toggle('hidden',s!=='off'&&s!=='failed');on('online-host',s==='off'||s==='failed');on('online-copy',s==='waiting');on('online-bot',s==='waiting');on('online-ready',s==='connected'&&!me);
 rematchLabel();
};
function rematchLabel(){const b=document.querySelector('#trial-result [data-action="retry-trial"]');if(!b||!online.match||!raceRun||mode!=='trial-result')return;b.innerHTML=online.ready[0]?'WAITING FOR THEM…':(online.ready[1]?'THEY WANT A REMATCH':'REMATCH')+' <span>ENTER</span>';}
function copyInvite(){const b=document.querySelector<HTMLButtonElement>('[data-action="online-copy"]')!,link=location.origin+location.pathname+'?join='+online.code,done=(t:string)=>{b.textContent=t;setTimeout(()=>{b.textContent='COPY INVITE LINK';},1600);};navigator.clipboard?.writeText(link).then(()=>done('COPIED'),()=>done(link))??done(link);}
$('#online-join').addEventListener('submit',e=>{e.preventDefault();void online.join(($('#online-input') as HTMLInputElement).value);});
window.addEventListener('pagehide',()=>online.leave());
let cine:RevealView|null=null,rematch=false,resultAt=0;
const raceHost:ArenaHost=Object.assign(Object.create(gauntletHost) as GauntletHost,{gearPressed(){const g=arenaGearQueued;arenaGearQueued=false;return g;},digitPressed(){const d=arenaDigit;arenaDigit=0;return d;},keyPressed(){const k=arenaKey;arenaKey=false;return k;},rivalLevel:rivalLevelNow,fightOver(won:boolean){rivalLevels[showdownDifficulty]=Math.max(-RIVAL_LEVELS_DOWN,Math.min(RIVAL_LEVELS,rivalLevelNow()+(won?1:-1)));try{localStorage.setItem(RIVAL_LEVEL_KEY,JSON.stringify(rivalLevels));}catch{/* storage blocked */}},fightsPlayed:()=>fightsPlayed,countFight(){fightsPlayed++;try{localStorage.setItem(FIGHTS_KEY,String(fightsPlayed));}catch{/* storage blocked */}},showResult(r:GauntletResult){resultLabels(true);online.playing=false;gauntletHost.showResult(r);resultAt=performance.now();rematchLabel();},
 pulsePressed(){const q=arenaPulseQueued;arenaPulseQueued=false;return q;},isSliding:()=>sliding,dashAge:()=>airDashCarry>0?FEEL.airDashCarryTime-airDashCarry:-1,dashFromGround:()=>dashFromGround,dashReady:()=>!race?.fight?.jammed[0]&&playerDashLock<=0&&airDashCooldown<=0,
 stun(t:number,lock=0){playerStun=Math.max(playerStun,t);if(lock>0){playerDashLock=Math.max(playerDashLock,lock);dashFlash=.9;dashFlashText='HIT // DASH + DOUBLE JUMP LOCKED '+lock.toFixed(2)+' S';dashQueue=0;}},view(v:RevealView|null){cine=v;},slowMo(t:number){if(liveOnline())return;slowMotionRemaining=Math.max(slowMotionRemaining,t);},hitstop(t:number){if(liveOnline())return;hitstopRemaining=Math.max(hitstopRemaining,t);}});
function resultLabels(isRace:boolean){const fight=!!(isRace&&race?.fight),howTo=!!(isRace&&race?.fight?.howTo),timeLabel=document.getElementById('trial-time-label');if(timeLabel)timeLabel.textContent=fight?'KNOCK-OFFS':'YOUR TIME';for(const id of ['trial-route','trial-cp'])document.getElementById(id)?.parentElement?.classList.toggle('hidden',fight);const best=document.getElementById('trial-best-label'),cp=document.getElementById('trial-cp-label'),cpValue=document.getElementById('trial-cp'),eyebrow=document.getElementById('trial-eyebrow');if(best)best.textContent=fight?'THE RUN':isRace?'RIVAL TIME':'PERSONAL BEST';if(cp)cp.textContent=isRace?'RIVAL':'CHECKPOINTS';if(cpValue)cpValue.textContent=isRace&&race?race.difficulty.toUpperCase():'3 / 3';if(eyebrow)eyebrow.textContent=fight?'SHOWDOWN // THE ARENA':isRace?'SHOWDOWN // THE RUN':'MOVEMENT TRIAL // ROUTE COMPLETE';const retry=document.querySelector('#trial-result [data-action="retry-trial"]');document.querySelector('#trial-result .statgrid')?.classList.toggle('hidden',howTo);if(howTo&&eyebrow)eyebrow.textContent='HOW TO PLAY // DONE';if(retry)retry.innerHTML=howTo?(afterHowTo==='practice'?'START THE FIGHT':'START A SHOWDOWN')+' <span>→</span>':isRace?'REMATCH <span>ENTER</span>':'RUN IT AGAIN <span>↻</span>';}
function startShowdown(net:Online['match']=null){
 clearTrialCourse();lastRunWasTrial=true;lastRunWasExpedition=false;lastRunWasDailyExpedition=false;
 trainingRun=false;dailyRun=false;dailySession=false;trialStarted=false;trialSplits=[];trialHudLast=0;trialTime=0;trialCheckpoint=0;
 sectorClearStarted=false;sectorClearDelay=0;hitstopRemaining=0;slowMotionRemaining=0;hurtIFrames=0;grappleCD=0;airDashCooldown=0;overdrive=0;
 stage=1;score=0;kills=0;maxHp=100;hp=100;damageBoost=1;fireRateBoost=1;abilityRegen=8;combo=1;bestCombo=1;comboTime=0;flowChainCount=0;flowChainTimer=0;flowSustainTimer=0;distance=0;bestSpeed=0;ability=100;reloadTime=0;reloadWeapon=null;
 clearEnemyProjectiles();clearPickups();clearRoomObjectives();clearKineticBarriers();
 for(const enemy of enemies){foes.remove(enemy.root);disposeEnemy(enemy);}enemies=[];
 for(const child of [...world.children]){world.remove(child);child.traverse(o=>{if(o instanceof THREE.Mesh){o.geometry.dispose();const mats=Array.isArray(o.material)?o.material:[o.material];mats.forEach(m=>m.dispose());}});}
 colliders.length=0;
 arenaPulseQueued=false;arenaGearQueued=false;arenaDigit=0;arenaKey=false;playerStun=0;arenaKind='';playerDashLock=0;dashFlash=0;dashQueue=0;airLiftUsed=false;race=startRaceRun(raceHost,showdownDifficulty,net);$('#race-hud').classList.remove('hidden');
 inrunControls.innerHTML=SHOWDOWN_CONTROLS;viewModel.visible=false;$('#hud').classList.add('gauntlet');
 $('#trial-route').textContent='THE RUN';mode='trial';gauntletRun=true;raceRun=true;ui('trial');note('SHOWDOWN // RACE YOUR RIVAL TO THE ARENA · CYAN IS YOURS · CRIMSON IS THEIRS');updateObjective();
}
/** Skip the race: a practice fight, the dummy, or HOW TO PLAY. */
function startArena(kind:ArenaKind){startShowdown();if(race){arenaKind=kind;skipToArena(race,raceHost,kind);}}
/** SHOWDOWN or ARENA PRACTICE from the menu: before the very first fight, offer HOW TO PLAY once. */
function playShowdown(what:'showdown'|'practice'){afterHowTo=what;if(!howToOffered&&fightsPlayed===0){ui('howto-offer');return;}if(what==='practice')startArena('practice');else startShowdown();}
function howToSeen(){howToOffered=true;try{localStorage.setItem(HOWTO_KEY,'1');}catch{/* storage blocked */}}
/** A rematch goes straight to the countdown: the click or key that asked for it also takes the mouse. */
function relock(){try{void Promise.resolve(canvas.requestPointerLock()).catch(()=>{});}catch{/* the player clicks instead */}rematch=!arenaKind;}
function setShowdownDifficulty(d:BotDifficulty){showdownDifficulty=d;try{localStorage.setItem(SHOWDOWN_DIFFICULTY_KEY,d);}catch{/* storage blocked */}document.querySelectorAll<HTMLButtonElement>('[data-difficulty]').forEach(b=>b.classList.toggle('active',b.dataset.difficulty===d));}
function updateTrial(dt:number){if(gauntletRun){if(race)updateRaceRun(race,raceHost,dt);else if(gauntlet)updateGauntletRun(gauntlet,gauntletHost,dt);return;}
 if(!trialStarted){if(document.pointerLockElement===canvas||['KeyW','KeyA','KeyS','KeyD','Space'].some(key=>keys.has(key))){trialStarted=true;trialPreviousPosition.copy(position);note('TRIAL LIVE // BEAT YOUR PREVIOUS ECHO');}else return;}trialTime+=dt;updateEchoPlayback(dt);if(trialCheckpoint<TRIAL_CHECKPOINTS.length){const gateZ=TRIAL_CHECKPOINTS[trialCheckpoint],crossed=trialPreviousPosition.z>gateZ&&position.z<=gateZ,inside=Math.abs(position.x)<=3.15&&position.y>=.25&&position.y<=5.4;if(crossed&&inside){trialCheckpoint++;trialSplits.push(trialTime);const split=trialTime.toFixed(2)+'s',previousSplit=trialBestSplits[trialCheckpoint-1]||0,delta=previousSplit>0?' · PB '+(previousSplit-trialTime>=0?'+':'')+(previousSplit-trialTime).toFixed(2)+'s':'';note('CHECKPOINT '+trialCheckpoint+' / 3 // '+split+delta);sound(660+trialCheckpoint*100,.12,'sine',.05);}else if(crossed&&!inside){note('MISSED GATE // PASS THROUGH THE CYAN FRAME');}}else if(trialPreviousPosition.z>TRIAL_FINISH_Z&&position.z<=TRIAL_FINISH_Z&&Math.abs(position.x)<=3.6&&position.y>=.25&&position.y<=5.8)finishTrial();trialPreviousPosition.copy(position);if(trialTime-trialHudLast>=.1){trialHudLast=trialTime;updateObjective();}}
function finishTrial(){const medal=getTrialMedal(trialTime),oldBest=trialBestTime;const previousSplits=trialBestSplits;trialBestTime=saveTrialTime(trialTime);trialBestSplits=saveTrialSplits(trialSplits);$('#trial-medal').textContent=medal==='UNRANKED'?'ROUTE COMPLETE.':medal+' MEDAL.';$('#trial-time').textContent=trialTime.toFixed(2)+'s';$('#trial-best').textContent=trialBestTime.toFixed(2)+'s';$('#trial-result-copy').textContent=(oldBest===0||trialTime<oldBest?'NEW PERSONAL BEST // '+medal+' CLEAR.':'PERSONAL BEST '+trialBestTime.toFixed(2)+'s // '+medal+' CLEAR.');$('#trial-splits').innerHTML=trialSplits.map((split,index)=>{const previous=previousSplits[index]||0,delta=previous>0?(previous-split>=0?'AHEAD ':'BEHIND ')+Math.abs(previous-split).toFixed(2)+'s':'FIRST SPLIT';return '<div class="trial-split"><span>CHECKPOINT '+(index+1)+'</span><b>'+split.toFixed(2)+'s</b><small>'+delta+'</small></div>';}).join('');career=updateCareer(career,draft=>{draft.achievements['first-trial']=1;if(medal==='PLATINUM'||medal==='GOLD')draft.achievements['gold-trial']=1;});ui('trial-result');sound(880,.28,'sine',.07);}
function startExpedition(daily=false,seedOverride?:string){clearTrialCourse();lastRunWasTrial=false;lastRunWasExpedition=true;extractionIntroRemaining=career.successfulExtractions===0?24:0;objectiveRefreshTimer=0;extracting=false;extractionProgress=0;impactBufferReady=true;lastRunWasDailyExpedition=daily;trainingRun=false;dailySession=daily;dailyRun=daily;dailyModifier=Math.floor(Date.now()/86400000)%dailyContracts.length;sectorClearStarted=false;sectorClearDelay=0;hitstopRemaining=0;slowMotionRemaining=0;slideJumpCarry=0;airDashCooldown=0;airDashCarry=0;airDashStyleTime=0;hurtIFrames=0;grappleCD=0;pulseCooldown=0;overdrive=0;stage=1;score=0;kills=0;maxHp=100;hp=maxHp;damageBoost=1;fireRateBoost=1;abilityRegen=career.unlockedModules.includes('kinetic-capacitor')?9.6:8;combo=1;bestCombo=1;comboTime=0;distance=0;bestSpeed=0;ability=100;reloadTime=0;reloadWeapon=null;mag={ARC:12,BREACH:6,RAIL:4};reserve={ARC:120,BREACH:48,RAIL:32};expeditionUnbanked=0;expeditionRoom=0;secretCacheFound=false;extractionPromptCooldown=0;career=updateCareer(career,draft=>{draft.expeditions+=1;if(daily)draft.lastDailySeed=getDailySeed();});mode='expedition';const seed=seedOverride||(daily?getDailySeed()+'-INDUSTRIAL':'RUN-'+Date.now().toString(36).toUpperCase()+'-'+Math.random().toString(36).slice(2,7).toUpperCase());buildExpedition(seed);ui('expedition');note('OBJECTIVE // CLIMB THE ROOM ROUTE // SECURE THE CORE TO OPEN THE BULKHEAD');updateObjective();}
function start(training=false,daily=false){clearTrialCourse();lastRunWasTrial=false;lastRunWasExpedition=false;trainingRun=training;dailySession=daily&&!training;dailyRun=dailySession;sectorClearStarted=false;sectorClearDelay=0;hitstopRemaining=0;slowMotionRemaining=0;slideJumpCarry=0;airDashCooldown=0;airDashCarry=0;airDashStyleTime=0;dailyModifier=Math.floor(Date.now()/86400000)%dailyContracts.length;stage=1;score=0;kills=0;maxHp=100;hp=maxHp;damageBoost=1;fireRateBoost=1;abilityRegen=8;combo=1;bestCombo=1;comboTime=0;distance=0;ability=100;reloadTime=0;reloadWeapon=null;mag={ARC:12,BREACH:6,RAIL:4};reserve={ARC:120,BREACH:48,RAIL:32};mode=training?'training':'playing';if(!training){save.runs++;persist();}buildArena();ui(mode);note(dailyRun?'DAILY CONTRACT // '+dailyContracts[dailyModifier]:training?'TRAINING // PRACTICE MOVEMENT':'OBJECTIVE // ELIMINATE ALL HOSTILES');updateObjective();}
function endRun(){if(mode==='expedition'){career=updateCareer(career,draft=>{draft.failedExpeditions+=1;draft.totalKills+=kills;draft.totalDistance+=Math.floor(distance);draft.bestScore=Math.max(draft.bestScore,Math.floor(score));draft.bestFlow=Math.max(draft.bestFlow,bestCombo);draft.bestSpeed=Math.max(draft.bestSpeed,bestSpeed);});$('#deathcopy').textContent='EXPEDITION FAILED // '+expeditionUnbanked+' UNBANKED DATA LOST // '+kills+' HOSTILES NEUTRALIZED.';ui('dead');return;}save.highestStage=Math.max(save.highestStage,stage);save.highestScore=Math.max(save.highestScore,Math.floor(score));save.kills+=kills;save.distance+=Math.floor(distance);save.longestCombo=Math.max(save.longestCombo,bestCombo);save.highestSpeed=Math.max(save.highestSpeed,bestSpeed);persist();career=recordLegacyRun(career,{sectors:stage,score,kills,distance,bestFlow:bestCombo,bestSpeed});$('#deathcopy').textContent='STAGE '+stage+' // SCORE '+Math.floor(score).toLocaleString()+' // '+kills+' ELIMINATIONS // BEST FLOW x'+bestCombo.toFixed(1)+'. PERSONAL BEST: '+save.highestScore.toLocaleString()+'.';ui('dead');}
function nextStage(choice:string){sectorClearStarted=false;sectorClearDelay=0;slowMotionRemaining=0;hitstopRemaining=0;airDashCooldown=0;airDashCarry=0;airDashStyleTime=0;if(choice==='damage')damageBoost=Math.min(1.8,damageBoost*1.12);if(choice==='fire')fireRateBoost=Math.min(1.7,fireRateBoost*1.12);if(choice==='health'){maxHp=Math.min(160,maxHp+15);hp=Math.min(maxHp,hp+30);}if(choice==='ability')abilityRegen=Math.min(20,abilityRegen+3);stage++;score+=stage*100;hp=Math.min(maxHp,hp+18);ability=Math.min(100,ability+25);mag.ARC=Math.min(12,mag.ARC+5);mag.BREACH=Math.min(6,mag.BREACH+2);mag.RAIL=Math.min(4,mag.RAIL+1);reserve.ARC=Math.min(120,reserve.ARC+14);reserve.BREACH=Math.min(48,reserve.BREACH+7);reserve.RAIL=Math.min(32,reserve.RAIL+5);mode='playing';buildArena();ui('playing');note('SECTOR '+String(stage).padStart(2,'0')+' // INCOMING');updateObjective();}
function hurt(n:number){if((mode!=='playing'&&mode!=='expedition')||hurtIFrames>0)return;if(mode==='expedition'&&career.unlockedModules.includes('impact-lining')&&impactBufferReady){n*=.65;impactBufferReady=false;note('IMPACT LINING // FIRST HIT REDUCED');}if(dailyRun&&dailyModifier===1)n*=1.35;hurtIFrames=.72;hp-=n;$('#hud').classList.add('taking-damage');setTimeout(()=>$('#hud').classList.remove('taking-damage'),180);sound(65,.13,'sawtooth',.06);if(hp<=0)endRun();hud();}
function damage(e:Enemy,n:number,critical=false,styleOverride=''){
 const movementSpeed=Math.hypot(velocity.x,velocity.z);
 const kineticMultiplier=airDashStyleTime>0?1.2:sliding?1.16:!grounded?1.12:movementSpeed>=FEEL.styleSpeedThreshold?1.15:1;
 n*=flowDamageMultiplier()*kineticMultiplier;
 if(critical){sound(FEEL.critPitch,.1,'triangle',.065);$('#crosshair').classList.add('critical-hit');}
 const speed=Math.hypot(velocity.x,velocity.z);
 const style=styleOverride||(airDashStyleTime>0?'DASH KILL':grapple?'TETHER KILL':sliding?'SLIDE KILL':!grounded?'AIR KILL':speed>=FEEL.styleSpeedThreshold?'HYPERSONIC':critical?'CORE BREAK':'');
 const stylePoints=style?Math.round(FEEL.styleKillScore*(1+(currentFlowTier()-1)*.2)):0;
 e.hp-=n;e.healthBar.visible=true;const ratio=clamp(e.hp/e.max,0,1);e.healthFill.scale.x=ratio;e.healthFill.position.x=-(1-ratio)*.55;e.root.scale.setScalar(1.1);
 const bonus=Math.floor(speed*1.8)+(grounded?0:35)+(sliding?25:0)+(grapple?50:0)+Math.round((kineticMultiplier-1)*180);
 score+=Math.round(n*.35+bonus)*combo*(dailyRun&&dailyModifier===1?1.4:1);
 if(e.hp<=0){
   e.alive=false;hitstopRemaining=Math.max(hitstopRemaining,FEEL.killHitstop);
   if(e.boss)slowMotionRemaining=Math.max(slowMotionRemaining,FEEL.bossKillSlowMotion);
   if(dailyRun&&dailyModifier===2){mag[weapon]=Math.min(weaponData[weapon].size,mag[weapon]+1);reserve[weapon]=Math.min(weapon==='ARC'?120:weapon==='BREACH'?48:32,reserve[weapon]+1);}
   if((kills+1)%2===0)spawnPickup(e.root.position);if(e.kind==='ANCHOR'&&mode==='expedition')career=updateCareer(career,draft=>{draft.achievements['anchor-breaker']=1;});
   addDeathBurst(e.root.position,({RUNNER:0xff7048,SNIPER:0x72c9ff,TANK:0xffb36b,DRONE:0xc29aff,INTERCEPTOR:0xffa04a,ANCHOR:0xff9b42} as Record<Kind,number>)[e.kind]);
   foes.remove(e.root);disposeEnemy(e);kills++;
   airJumps=1;grappleCD=0;
   const oldAbility=ability;ability=Math.min(100,ability+FEEL.killAbilityRefund);
   const oldHp=hp;if(style&&style!=='CORE BREAK')hp=Math.min(maxHp,hp+FEEL.aggressionHealthRefund);
   const energyRefund=Math.round(ability-oldAbility),healthRefund=Math.round(hp-oldHp);
   const previousTier=currentFlowTier();combo=Math.min(8,combo+.35);comboTime=4.5;bestCombo=Math.max(bestCombo,combo);const newTier=currentFlowTier();const tierCallout=newTier>previousTier?' · FLOW TIER '+newTier+' // +'+Math.round((newTier-1)*FEEL.flowDamagePerTier*100)+'% DAMAGE':'';
   score+=Math.round((100+bonus)*combo)*(dailyRun&&dailyModifier===1?1.4:1)+stylePoints;
   const movementLabel=velocity.length()>13?'KINETIC ELIMINATION':!grounded?'AIRBORNE ELIMINATION':'HOSTILE NEUTRALIZED';
   note((style?style+' // +'+stylePoints+' STYLE · ':'')+movementLabel+' · +'+energyRefund+'% ENERGY'+(healthRefund>0?' · +'+healthRefund+' HP':'')+tierCallout);
   sound(FEEL.killPitchBase+combo*FEEL.killPitchPerFlow,.13,'triangle',.05);
   if(e.boss){save.bossesDefeated++;persist();$('#bossbar').classList.add('hidden');}
 }else{
   e.root.userData.hitFlash=FEEL.hitFlashDuration;e.root.userData.stagger=FEEL.hitStaggerDuration;
   if(critical)note('CRITICAL // CORE HIT · 2.5X DAMAGE');else sound(160,.035,'square',.02);
 }
 hud();
}
function shoot(){
 if(fireCD>0||reloadTime>0)return;
 if(mag[weapon]<=0){note('MAG EMPTY // PRESS R TO RELOAD');$('#ammo').classList.add('ammo-low');reload();return;}
 const w=weaponData[weapon];mag[weapon]--;fireCD=w.rate/fireRateBoost;
 sound(weapon==='RAIL'?110:weapon==='BREACH'?75:220,weapon==='BREACH'?.2:.09,weapon==='RAIL'?'triangle':'sawtooth',weapon==='BREACH'?.09:.045);
 const aimObject=renderer.xr.isPresenting?rightController:camera,shotOrigin=aimObject.getWorldPosition(new THREE.Vector3());const dir=new THREE.Vector3();aimObject.getWorldDirection(dir);const targets=[...enemies.filter(e=>e.alive).flatMap(e=>[e.hitProxy,e.core]),...explosives.filter(barrel=>barrel.alive).map(barrel=>barrel.body)];
 for(let i=0;i<(weapon==='BREACH'?7:1);i++){
   const shotDir=dir.clone().add(new THREE.Vector3((Math.random()-.5)*w.spread,(Math.random()-.5)*w.spread,0).applyQuaternion(aimObject.getWorldQuaternion(new THREE.Quaternion()))).normalize();
   ray.set(shotOrigin,shotDir);ray.far=weapon==='RAIL'?150:65;
   const hits=ray.intersectObjects(targets,false);
   const blockers=ray.intersectObjects(world.children,true);
   const firstBlocker=blockers[0];
   const hit=hits[0]&&(!firstBlocker||hits[0].distance<firstBlocker.distance)?hits[0]:undefined;
   const end=hit?hit.point:firstBlocker?firstBlocker.point:shotOrigin.clone().addScaledVector(shotDir,ray.far);
   const muzzle=shotOrigin.clone().addScaledVector(shotDir,.8).add(new THREE.Vector3(.16,-.12,0).applyQuaternion(aimObject.getWorldQuaternion(new THREE.Quaternion())));
   if(i===0){const shotPos=shotGeometry.attributes.position as THREE.BufferAttribute;shotPos.setXYZ(0,muzzle.x,muzzle.y,muzzle.z);shotPos.setXYZ(1,end.x,end.y,end.z);shotPos.needsUpdate=true;shotGeometry.computeBoundingSphere();shotMaterial.color.setHex(weapon==='RAIL'?0x8feaff:weapon==='BREACH'?0xff5a24:0xffd18a);playerShot.visible=true;playerShotLife=weapon==='RAIL'?.2:.16;muzzleFlash.material.color.setHex(weapon==='RAIL'?0x9ceaff:0xffb15e);muzzleFlash.material.opacity=1;muzzleFlash.scale.setScalar(weapon==='BREACH'?1.8:1);muzzleFlash.visible=true;muzzleLife=.075;}
   if(hit){
     const target=enemies.find(e=>e.alive&&(e.hitProxy===hit.object||e.core===hit.object)),critical=!!target&&target.core===hit.object;
     $('#crosshair').classList.add('hit');$('#crosshair').classList.add('hit-confirm');if(critical)$('#crosshair').classList.add('critical-hit');setTimeout(()=>$('#crosshair').classList.remove('hit','hit-confirm','critical-hit'),140);
     if(target)damage(target,w.damage*damageBoost*(critical?2.5:1),critical);else{const barrel=explosives.find(item=>item.alive&&item.body===hit.object);if(barrel)detonateVolatile(barrel);}
   }
 }
 if(weapon==='RAIL')velocity.addScaledVector(dir,-.45);
 hud();
}
function reload(){if(reloadTime>0||mag[weapon]===weaponData[weapon].size||reserve[weapon]<=0)return;reloadWeapon=weapon;reloadTime=weaponData[weapon].reload;$('#ammo').classList.remove('ammo-low');$('#ammo').classList.add('reloading');note('RELOADING '+weaponData[weapon].name+' // '+weaponData[weapon].reload.toFixed(1)+' SEC');}
function grappleStart(){if(grappleCD>0)return;const d=new THREE.Vector3();camera.getWorldDirection(d);ray.set(camera.position,d);ray.far=FEEL.grappleRange;let hit=ray.intersectObjects(world.children);if(!hit.length){const offsets=[new THREE.Vector3(FEEL.grappleAssistAngle,0,0),new THREE.Vector3(-FEEL.grappleAssistAngle,0,0),new THREE.Vector3(0,FEEL.grappleAssistAngle,0),new THREE.Vector3(0,-FEEL.grappleAssistAngle,0)];for(const offset of offsets){const assisted=d.clone().add(offset).normalize();ray.set(camera.position,assisted);hit=ray.intersectObjects(world.children);if(hit.length)break;}}if(hit.length){grapple=hit[0].point.clone();grappleCD=2;note('TETHER ACQUIRED');sound(680,.13,'sine',.045);}else note('NO GRAPPLE ANCHOR');}
function enemyBlocked(x:number,z:number,y:number,radius:number,height:number){
 for(const c of colliders){
  if(c.max.y<=y+.05||c.min.y>=y+height)continue;
  if(c.max.x>x-radius&&c.min.x<x+radius&&c.max.z>z-radius&&c.min.z<z+radius)return true;
 }
 return false;
}
function moveEnemy(p:THREE.Vector3,dx:number,dz:number,radius=.5,height=2.35){
 const steps=Math.max(1,Math.ceil(Math.max(Math.abs(dx),Math.abs(dz))/.12)),sx=dx/steps,sz=dz/steps;
 for(let i=0;i<steps;i++){
  const nx=p.x+sx;
  if(!enemyBlocked(nx,p.z,p.y,radius,height))p.x=nx;
  const nz=p.z+sz;
  if(!enemyBlocked(p.x,nz,p.y,radius,height))p.z=nz;
 }
}
function findClearEnemySpawn(kind:Kind,requested:THREE.Vector3):THREE.Vector3|null{
 const drone=kind==='DRONE',radius=drone?1.05:kind==='TANK'?1:kind==='ANCHOR'?.98:.86,height=drone?1.25:kind==='TANK'?3:2.8;
 let best:THREE.Vector3|null=null,bestScore=Infinity;
 for(let ring=0;ring<=8;ring++){
  for(let xi=-ring;xi<=ring;xi++)for(let zi=-ring;zi<=ring;zi++){
   if(ring>0&&Math.abs(xi)!==ring&&Math.abs(zi)!==ring)continue;
   const x=clamp(requested.x+xi*.8,-13.7,13.7),z=clamp(requested.z+zi*.8,-89.5,18.5),y=drone?3:0;
   if(enemyBlocked(x,z,y,radius,height))continue;
   if(enemies.some(e=>e.alive&&Math.hypot(e.root.position.x-x,e.root.position.z-z)<(e.kind==='TANK'?2.1:1.7)))continue;
   const playerGap=Math.hypot(position.x-x,position.z-z);
   if(playerGap<4.5)continue;
   const score=(x-requested.x)**2+(z-requested.z)**2+(playerGap<7?(7-playerGap)*2:0);
   if(score<bestScore){bestScore=score;best=new THREE.Vector3(x,y,z);}
  }
  if(best&&bestScore<1.5)break;
 }
 return best;
}
function spawnAtClearPoint(kind:Kind,requested:THREE.Vector3,boss=false,roomIndex=-1){
 const safe=findClearEnemySpawn(kind,requested);
 if(!safe){note('SECURITY SPAWN BLOCKED // CLEAR SPACE');return;}
 spawn(kind,safe,boss,roomIndex);const enemy=enemies[enemies.length-1];if(enemy){enemy.max*=1.22;enemy.hp=enemy.max;enemy.speed*=1.14;enemy.cool=Math.min(enemy.cool,.55);}
}
function updateEnemies(dt:number){
 for(const e of enemies){
   if(!e.alive)continue;
   e.root.scale.setScalar(THREE.MathUtils.damp(e.root.scale.x,1,14,dt));
   if(e.root.userData.hitFlash>0){e.root.userData.hitFlash=Math.max(0,e.root.userData.hitFlash-dt);const hm=e.root.userData.hitMaterial as THREE.MeshStandardMaterial|undefined;if(hm)hm.emissiveIntensity=e.root.userData.hitFlash>0?FEEL.hitFlashEmissive:FEEL.hitFlashRestEmissive;}
   if(e.root.userData.stagger>0){e.root.userData.stagger=Math.max(0,e.root.userData.stagger-dt);e.root.lookAt(position.x,e.root.position.y+.5,position.z);continue;}
   const p=e.root.position,d=position.clone().sub(p),dist=d.length();e.cool-=dt;
   if(e.kind==='DRONE'){
     p.y=3+Math.sin(performance.now()*.001+e.root.id)*.8;
     const toward=d.clone();toward.y=0;const horizontalDist=toward.length();if(horizontalDist>.001)toward.normalize();const strafe=new THREE.Vector3(-toward.z,0,toward.x);
     if(horizontalDist>8){const verticalGap=Math.abs(position.y-p.y),drift=verticalGap>1.8?0:Math.sin(performance.now()*.0014+e.root.id)*.22;moveEnemy(p,(toward.x*.78+strafe.x*drift)*e.speed*dt,(toward.z*.78+strafe.z*drift)*e.speed*dt,1.05,1.25);}
     if(e.cool<0&&e.windup<=0&&dist<28){e.windup=.62;e.cool=3.8;const from=p.clone();from.y=p.y;addTracer(from,position.clone(),0xff315b,.62);note('DRONE CHARGING // BREAK LINE OF SIGHT');}
     if(e.windup>0){e.windup-=dt;if(e.windup<=0){const from=p.clone();from.y=p.y;launchEnemyProjectile(from,position.clone(),15,4);note('DRONE // PLASMA SHOT');}}
   }else if(e.kind==='ANCHOR'){
     const fieldRing=e.root.userData.fieldRing as THREE.Mesh|undefined;
     if(e.cool<0&&e.windup<=0&&dist<15){e.windup=1.2;e.cool=5.8;note('ANCHOR FIELD // MOVE CLEAR BEFORE THE PULSE');}
     if(e.windup>0){e.windup=Math.max(0,e.windup-dt);if(fieldRing){fieldRing.visible=true;const charge=1-e.windup/1.2;fieldRing.scale.setScalar(.28+charge*.72);(fieldRing.material as THREE.MeshBasicMaterial).opacity=.25+charge*.55;}if(e.windup<=0){if(fieldRing)fieldRing.visible=false;const gap=position.distanceTo(p);if(gap<15){const pull=p.clone().sub(position);pull.y=0;if(pull.lengthSq()>.001)velocity.addScaledVector(pull.normalize(),8.5);velocity.y=Math.max(velocity.y,2.2);note('ANCHOR PULSE // BREAK ITS GRAVITY WELL');}}}
   }else if(['RUNNER','INTERCEPTOR','TANK'].includes(e.kind)){
     if(dist>2.8&&e.windup<=0){
       const toward=d.clone();toward.y=0;const horizontalDist=toward.length();if(horizontalDist>.001)toward.normalize();
       const flank=new THREE.Vector3(-toward.z,0,toward.x);
       const verticalGap=Math.abs(position.y-p.y),canFlank=verticalGap<1.6&&horizontalDist>3.4&&horizontalDist<9;
       const flankBias=canFlank?Math.sin(performance.now()*.00115+e.root.id)*(e.kind==='TANK'?.08:e.kind==='INTERCEPTOR'?.24:.12):0;
       const approach=horizontalDist<3.4?0:1;
       const speed=e.speed*(e.boss?1.3:1);
       const desired=toward.multiplyScalar(approach).addScaledVector(flank,flankBias);
       moveEnemy(p,desired.x*speed*dt,desired.z*speed*dt,e.boss?1.35:e.kind==='TANK'?1:.86,e.boss?4.5:e.kind==='TANK'?3:2.8);
     }
     if((dist<=2.8||Math.abs(position.y-p.y)>2.2&&Math.hypot(position.x-p.x,position.z-p.z)<7)&&e.cool<0&&e.windup<=0){e.windup=e.kind==='TANK'?1.0:e.kind==='INTERCEPTOR'?.34:.52;e.cool=e.kind==='TANK'?3.1:2.45;addTracer(p.clone().add(new THREE.Vector3(0,1,0)),position.clone(),e.kind==='TANK'?0xff8b3d:0xff315b,e.windup);note(e.kind+' // ATTACK WINDUP — MOVE');}
     if(e.windup>0){e.windup-=dt;if(e.windup<=0){const toward=position.clone().sub(p),gap=toward.length();if(gap<3.6){addTracer(p.clone().add(new THREE.Vector3(0,1,0)),position.clone(),0xff243f,.22);hurt(e.kind==='TANK'?12:e.kind==='INTERCEPTOR'?8:6);note(e.kind+' // STRIKE');}else if(Math.abs(position.y-p.y)>2.2&&Math.hypot(position.x-p.x,position.z-p.z)<7){launchEnemyProjectile(p.clone().add(new THREE.Vector3(0,1.2,0)),position.clone(),16,5);note(e.kind+' // ANTI-AIR BURST');}else{const lunge=toward.normalize().multiplyScalar(e.kind==='TANK'?2.2:4.2);moveEnemy(p,lunge.x,lunge.z,e.boss?1.35:e.kind==='TANK'?1:.86,e.boss?4.5:e.kind==='TANK'?3:2.8);note(e.kind+' // LUNGE MISSED');}}}
   }else if(e.kind==='SNIPER'){
     if(e.cool<0&&dist<35&&e.windup<=0){const from=p.clone().add(new THREE.Vector3(0,1.5,0));e.windup=.72;e.cool=4.25;addTracer(from,position.clone(),0xff315b,.72);note('SNIPER LOCK // BREAK LINE OF SIGHT');}
     if(e.windup>0){e.windup-=dt;if(e.windup<=0){const from=p.clone().add(new THREE.Vector3(0,1.5,0));launchEnemyProjectile(from,position.clone(),29,6);note('SNIPER // ROUND FIRED');}}
   }
   if(e.boss&&e.cool<0){const from=p.clone().add(new THREE.Vector3(0,1,0)),aim=position.clone();launchEnemyProjectile(from,aim,11,7);const side=new THREE.Vector3(-(aim.z-p.z),0,aim.x-p.x).normalize();launchEnemyProjectile(from,aim.clone().addScaledVector(side,3.2),10,5);launchEnemyProjectile(from,aim.clone().addScaledVector(side,-3.2),10,5);addTracer(from,aim,0xff315b,.55);note('BOSS // TRI-BURST — BREAK THE PATTERN');e.cool=4.6;}
   e.root.lookAt(position.x,p.y+.5,position.z);if(e.healthBar.visible)e.healthBar.lookAt(camera.position);
 }
}
function collides(p:THREE.Vector3){if(gauntletRun)return bodyHits(colliders,p.x,p.y,p.z,sliding);const r=.34,minY=p.y-1.66,maxY=p.y-.08,minX=p.x-r,maxX=p.x+r,minZ=p.z-r,maxZ=p.z+r;return colliders.some(c=>c.max.y>minY&&c.min.y<maxY&&c.max.x>minX&&c.min.x<maxX&&c.max.z>minZ&&c.min.z<maxZ);}
function depenetratePlayer():boolean{
 const radius=.34,skin=.025;
 for(let iteration=0;iteration<12;iteration++){
  let best:{axis:'x'|'z';target:number;depth:number}|null=null;
  const minY=position.y-1.66,maxY=position.y-.08;
  for(const c of colliders){
   if(c.max.y<=minY||c.min.y>=maxY)continue;
   const overlapX=Math.min(position.x+radius,c.max.x)-Math.max(position.x-radius,c.min.x);
   const overlapZ=Math.min(position.z+radius,c.max.z)-Math.max(position.z-radius,c.min.z);
   if(overlapX<=0||overlapZ<=0)continue;
   if(overlapX<=overlapZ){const side=position.x<(c.min.x+c.max.x)*.5?-1:1;const target=side<0?c.min.x-radius-skin:c.max.x+radius+skin;const depth=overlapX+skin;if(!best||depth<best.depth)best={axis:'x',target,depth};}
   else{const side=position.z<(c.min.z+c.max.z)*.5?-1:1;const target=side<0?c.min.z-radius-skin:c.max.z+radius+skin;const depth=overlapZ+skin;if(!best||depth<best.depth)best={axis:'z',target,depth};}
  }
  if(!best)return true;
  if(best.axis==='x'){position.x=best.target;velocity.x=0;}else{position.z=best.target;velocity.z=0;}
 }
 return !collides(position);
}
function movePlayer(dt:number){
 camera.getWorldDirection(forward);forward.y=0;forward.normalize();right.crossVectors(forward,new THREE.Vector3(0,1,0)).normalize();
 move.set(0,0,0);if(keys.has('KeyW'))move.add(forward);if(keys.has('KeyS'))move.sub(forward);if(keys.has('KeyD'))move.add(right);if(keys.has('KeyA'))move.sub(right);if(renderer.xr.isPresenting){move.addScaledVector(forward,-vrMoveY);move.addScaledVector(right,vrMoveX);}if(move.lengthSq())move.normalize();
 if(playerStun>0){playerStun=Math.max(0,playerStun-dt);move.set(0,0,0);}
 if(playerDashLock>0)playerDashLock=Math.max(0,playerDashLock-dt);if(dashFlash>0)dashFlash=Math.max(0,dashFlash-dt);
 // Arena: a dash pressed during its short cooldown fires the moment it is ready (never lost).
 if(dashQueue>0){dashQueue=Math.max(0,dashQueue-dt);if(race?.fight&&airDashCooldown<=0&&playerDashLock<=0){dashQueue=0;airDash();}}
 const sprint=sprintOn||vrSprint;
 const slideHeld=slideMode()&&(keys.has('KeyE')||rmbHeld||vrSlide);
 const runMax=overdrive>0?17:sprint?MOMENTUM.sprintSpeed:MOMENTUM.walkSpeed;
 const hs=Math.hypot(velocity.x,velocity.z);
 // Perfect landing, late half: Jump or Slide pressed just after touchdown still counts.
 if(freshPress){freshPress=false;pressAge=0;if(landGrace>0&&!landAwarded)perfectLanding(true);}
 // Slide (hold E or the right mouse button) is the speed tool: it starts on the ground and lasts while held.
 if(slideHeld&&grounded&&!sliding&&hs>MOMENTUM.slideStartSpeed&&slideCooldown<=0){sliding=true;slideTime=0;const k=slideEntrySpeed(hs,runMax)/hs;velocity.x*=k;velocity.z*=k;sound(105,.11,'triangle',.035);}
 if(sliding){slideTime+=dt;if(!slideHeld||hs<MOMENTUM.slideEndSpeed||(!grounded&&coyote<=0)){
   // Under a slot (or the big drop's bar, falling off its lip) you cannot stand up: the slide goes on, on the ground at a crawl at least.
   if(gauntletRun&&standBlocked(colliders,position)){if(grounded&&hs<MOMENTUM.slideEndSpeed+.5){const k=(MOMENTUM.slideEndSpeed+.5)/Math.max(hs,.01);if(hs>.01){velocity.x*=k;velocity.z*=k;}else{velocity.x=forward.x*(MOMENTUM.slideEndSpeed+.5);velocity.z=forward.z*(MOMENTUM.slideEndSpeed+.5);}}}
   else{sliding=false;slideCooldown=.2;}}}
 if(slideCooldown>0)slideCooldown=Math.max(0,slideCooldown-dt);
 const accel=grounded?(sliding?4.2:sprint?21:18):FEEL.airStrafeAcceleration*(career.unlockedModules.includes('air-control')?1.1:1);
 const speedBeforeInput=Math.hypot(velocity.x,velocity.z);
 if(move.lengthSq()){
   const steer=sliding?.32:1;
   velocity.x+=move.x*accel*dt*steer;velocity.z+=move.z*accel*dt*steer;
 }else if(grounded&&!sliding){
   const drag=Math.exp(-(sprint?3.4:7.2)*dt);
   velocity.x*=drag;velocity.z*=drag;
 }
 // Input steers, but it can only push speed up to the run speed: everything above comes from skill.
 {const after=Math.hypot(velocity.x,velocity.z),inputCap=Math.max(runMax,speedBeforeInput);if(after>inputCap){velocity.x*=inputCap/after;velocity.z*=inputCap/after;}}
 // Momentum (src/game/Momentum.ts): no hard cap. Running bleeds the excess fast, sliding bleeds slowly
 // and accelerates downhill, the air has soft quadratic drag.
 {const s0=Math.hypot(velocity.x,velocity.z);let s=s0;
  if(grounded&&sliding)s=Math.max(0,s-MOMENTUM.slideFriction*dt);else if(grounded)s=groundSpeedStep(s,runMax,dt);else s=airSpeedStep(s,dt);
  s=Math.min(s,MOMENTUM.hardCeiling);
  if(s0>.001&&s!==s0){velocity.x*=s/s0;velocity.z*=s/s0;}
  if(grounded&&sliding&&rampGrade!==0){const a=MOMENTUM.gravity*MOMENTUM.slideSlopeScale*rampGrade/Math.sqrt(1+rampGrade*rampGrade)*dt;if(rampAxisX)velocity.x-=a;else velocity.z-=a;}}
 if(!grounded)velocity.y-=(gauntletRun&&gauntlet&&position.y<gauntlet.course.layout.heavyGravityBelowY?34:22)*(airDashCarry>FEEL.airDashCarryTime-FEEL.airDashGlideTime?FEEL.airDashGlideGravity:1)*dt;
 // Arena: the hit lock also holds the air jump (shown; a locked press flashes instead of failing silently).
 const hitLockedJump=!!race?.fight&&playerDashLock>0&&!grounded&&coyote<=0&&wallrun<=0;
 if(hitLockedJump&&jumpBuffer>0&&airJumps>0&&playerStun<=0){jumpBuffer=0;arenaDashFail('HIT LOCK // NO DOUBLE JUMP '+playerDashLock.toFixed(1)+' S');}
 if(jumpBuffer>0&&!hitLockedJump&&(grounded||coyote>0||wallrun>0||airJumps>0)&&(!gauntletRun||jumpRoom(colliders,position,sliding))){
   const airJump=!(grounded||coyote>0||wallrun>0);velocity.y=sliding?MOMENTUM.slideJumpVy:airJump?MOMENTUM.airJumpVy:MOMENTUM.jumpVy;if(airJump)airJumps--;else airJumps=1;
   if(sliding){const s=Math.hypot(velocity.x,velocity.z);if(s>.01){const k=(s+skillGain(MOMENTUM.slideJumpBoost,s))/s;velocity.x*=k;velocity.z*=k;}slideJumpCarry=FEEL.slideJumpCarryTime;sliding=false;slideCooldown=.3;}
   if(wallrun>0)velocity.x+=wallSide*-6;
   grounded=false;coyote=0;wallrun=0;jumpBuffer=0;
   sound(airJump?520:360,.075,'triangle',.035);if(airJump)note('AIR JUMP // SECOND IMPULSE');
 }
 // Break optional side-route gates only when the player actually commits to a fast impact.
 const horizontalSpeed=Math.hypot(velocity.x,velocity.z);
 if(horizontalSpeed>=10.5){collisionProbe.set(position.x+velocity.x*dt*1.5,position.y,position.z+velocity.z*dt*1.5);for(const barrier of kineticBarriers){if(barrier.active){const r=.34,minY=collisionProbe.y-1.66,maxY=collisionProbe.y-.08;if(barrier.collider.max.y>minY&&barrier.collider.min.y<maxY&&barrier.collider.max.x>collisionProbe.x-r&&barrier.collider.min.x<collisionProbe.x+r&&barrier.collider.max.z>collisionProbe.z-r&&barrier.collider.min.z<collisionProbe.z+r){breakKineticBarrier(barrier);break;}}}}
 // Resolve any pre-existing overlap before applying fresh movement. This prevents a fast frame
 // or a corner collision from leaving the player permanently embedded in a wall.
 if(collides(position)&&!depenetratePlayer()){
   position.copy(lastSafePosition);velocity.x=0;velocity.z=0;grapple=null;sliding=false;
 }
 const stepCount=Math.min(96,Math.max(1,Math.ceil(Math.max(Math.abs(velocity.x*dt),Math.abs(velocity.z*dt))/.12)));
 const stepX=velocity.x*dt/stepCount,stepZ=velocity.z*dt/stepCount;
 if(grounded){dashedInAir=false;airLiftUsed=false;}
 if(gauntletRun){moverState.grounded=grounded;moverState.coyote=coyote;moverState.sliding=sliding;moveWithCollision(colliders,position,velocity,dt,moverState,moveResult);sliding=moverState.sliding;}
 else for(let step=0;step<stepCount;step++){
   collisionProbe.set(position.x+stepX,position.y,position.z);
   if(!collides(collisionProbe))position.x+=stepX;else{velocity.x=0;sliding=false;}
   collisionProbe.set(position.x,position.y,position.z+stepZ);
   if(!collides(collisionProbe))position.z+=stepZ;else{velocity.z=0;sliding=false;}
 }
 if(collides(position)){
   const recovered=depenetratePlayer();
   if(!recovered){position.copy(lastSafePosition);velocity.x=0;velocity.z=0;note('SAFE POSITION RECOVERY');}
   else{velocity.x*=.35;velocity.z*=.35;note('WALL SLIDE // MOMENTUM REDIRECTED');}
   sliding=false;grapple=null;
 }
 if(!collides(position))lastSafePosition.copy(position);
 const fallSpeed=Math.abs(velocity.y),y=position.y+velocity.y*dt;let support:THREE.Box3|undefined;
 if(velocity.y<=0){
   const feet=position.y-1.7,nextFeet=y-1.7;
   support=colliders.find(c=>position.x>c.min.x-.34&&position.x<c.max.x+.34&&position.z>c.min.z-.34&&position.z<c.max.z+.34&&feet>=c.max.y-.06&&nextFeet<=c.max.y+1e-6&&c.max.y>=0); // 1e-6: (top+1.7)-1.7 can round above top and flicker grounded every tick
 }
 // Ramps (Gauntlet chutes): a sloped top along z. While grounded, stick to the slope going down or up.
 let rampTop=NaN;
 if(!support&&velocity.y<=0&&rampSurfaces.length){const feet=position.y-1.7,nextFeet=y-1.7;for(const r of rampSurfaces){const ax=r.axis==='x';if(ax?(position.z<r.minZ-.2||position.z>r.maxZ+.2||position.x<r.minX||position.x>r.maxX):(position.x<r.minX-.2||position.x>r.maxX+.2||position.z<r.minZ||position.z>r.maxZ))continue;const g=(r.yB-r.yA)/(r.sB-r.sA),top=r.yA+((ax?position.x:position.z)-r.sA)*g,slack=.06+Math.abs(g*(ax?velocity.x:velocity.z)*dt)*1.5;if(feet>=top-slack&&nextFeet<=top+(grounded?slack+.04:1e-6)){rampTop=top;rampGrade=g;rampAxisX=ax;break;}}}
 if(isNaN(rampTop))rampGrade=0;
 let landed=false;
 if(support){position.y=support.max.y+1.7;landed=!grounded;velocity.y=0;grounded=true;coyote=FEEL.coyoteTime;airJumps=1;}
 else if(!isNaN(rampTop)){position.y=rampTop+1.7;landed=!grounded;velocity.y=0;grounded=true;coyote=FEEL.coyoteTime;airJumps=1;}
 else if(y<=1.7&&!gauntletRun){position.y=1.7;landed=!grounded;velocity.y=0;grounded=true;coyote=FEEL.coyoteTime;airJumps=1;}
 else{if(grounded)airJumps=MOMENTUM.fallAirJumps;position.y=y;grounded=false;coyote=Math.max(0,coyote-dt);}
 if(!grounded&&wasGrounded)fallStartY=position.y;
 // Race pads: boost (speed) or launch (up). Once per visit.
 if(gauntletRun&&racePads.length){const pad=padUnder(racePads,position,grounded);if(pad&&pad.id!==lastPadId){applyPad(pad,velocity);if(pad.kind==='launch'){grounded=false;coyote=0;airJumps=1;sliding=false;sound(440,.16,'sine',.055);note('LAUNCH // AIR JUMP AT THE TOP');}else{sound(620,.12,'sawtooth',.04);note('BOOST // +'+Math.round(MOMENTUM.padBoost)+' M/S');}}lastPadId=pad?pad.id:'';}
 if(landed&&wasGrounded===false&&airTime>=MOMENTUM.perfectMinAirTime){if(pressAge<=MOMENTUM.perfectWindowBefore)perfectLanding(false);else{const s=Math.hypot(velocity.x,velocity.z),k=s>.01?normalLandingSpeed(s)/s:1;landSpeedPre=s;velocity.x*=k;velocity.z*=k;landGrace=MOMENTUM.perfectWindowAfter;landAwarded=false;}}
 if(landed&&wasGrounded===false){landingKick=Math.min(.16,fallSpeed*.009);sound(95,.055,'triangle',.018);const landingSpeed=Math.hypot(velocity.x,velocity.z),landingHeight=position.y-1.7;const drop=fallStartY-position.y;if(mode==='expedition'&&landingSpeed>=8.5){const label=airDashStyleTime>0?'DASH LANDING':slideJumpCarry>0?'SLIDE TRANSFER':landingHeight>1?'ELEVATED LANDING':'CLEAN LANDING';registerFlowTrick(label,Math.round(45+landingSpeed*7+Math.max(0,landingHeight)*8));}if(mode==='expedition'&&drop>3.2){const impact=Math.min(85,Math.round((drop-3.2)*12));hurt(impact);note('HARD LANDING // -'+impact+' HP');}}
 wasGrounded=grounded;
 airTime=grounded?0:airTime+dt;pressAge=Math.min(9,pressAge+dt);if(landGrace>0)landGrace=Math.max(0,landGrace-dt);
 if(position.y< -8)hurt(100);
 // Keep the player inside the actual arena walls, not an arbitrary 40m sub-area.
 if(mode==='expedition'&&expeditionLayout){position.x=clamp(position.x,-expeditionLayout.bounds.halfWidth+.5,expeditionLayout.bounds.halfWidth-.5);position.z=clamp(position.z,expeditionLayout.bounds.minZ+.5,expeditionLayout.bounds.maxZ-.5);}else if(gauntletRun&&race){const b=race.course.layout.bounds;position.x=clamp(position.x,b.minX,b.maxX);position.z=clamp(position.z,b.minZ,b.maxZ);}else if(gauntletRun&&gauntlet){const b=gauntlet.course.layout.bounds;position.x=clamp(position.x,b.minX,b.maxX);position.z=clamp(position.z,b.minZ,b.maxZ);}else{position.x=clamp(position.x,-25.4,25.4);position.z=clamp(position.z,-25.4,25.4);}
 if(flowChainTimer>0)flowChainTimer=Math.max(0,flowChainTimer-dt);else if(flowChainCount>0)flowChainCount=0;
 if(hurtIFrames>0)hurtIFrames=Math.max(0,hurtIFrames-dt);if(grappleCD>0)grappleCD-=dt;if(airDashCooldown>0)airDashCooldown=Math.max(0,airDashCooldown-dt);if(airDashCarry>0)airDashCarry=Math.max(0,airDashCarry-dt);if(airDashStyleTime>0)airDashStyleTime=Math.max(0,airDashStyleTime-dt);if(jumpBuffer>0)jumpBuffer-=dt;if(slideJumpCarry>0)slideJumpCarry=Math.max(0,slideJumpCarry-dt);if(fireCD>0)fireCD-=dt;
 if(playerShotLife>0){playerShotLife-=dt;if(playerShotLife<=0)playerShot.visible=false;}if(muzzleLife>0){muzzleLife-=dt;muzzleFlash.material.opacity=Math.max(0,muzzleLife/.055);if(muzzleLife<=0)muzzleFlash.visible=false;}
 if(reloadTime>0){reloadTime-=dt;if(reloadTime<=0&&reloadWeapon){const w=reloadWeapon,n=Math.min(weaponData[w].size-mag[w],reserve[w]);mag[w]+=n;reserve[w]-=n;reloadWeapon=null;$('#ammo').classList.remove('reloading','ammo-low');hud();}}
 if(overdrive>0)overdrive-=dt;if(pulseCooldown>0)pulseCooldown=Math.max(0,pulseCooldown-dt);if(ability<100)ability=Math.min(100,ability+dt*((dailyRun&&dailyModifier===0?16:abilityRegen)+(currentFlowTier()-1)*FEEL.flowAbilityRegenPerTier));
 const speed=Math.hypot(velocity.x,velocity.z);walkPhase+=dt*speed*.5;distance+=speed*dt;bestSpeed=Math.max(bestSpeed,speed);
 if(speed>12&&grounded){comboTime=Math.max(comboTime,.3);score+=speed*dt*.3;flowSustainTimer+=dt;if(flowSustainTimer>=1.8){flowSustainTimer=0;registerFlowTrick('REDLINE',35);}}else flowSustainTimer=0;if(comboTime>0)comboTime-=dt;else combo=Math.max(1,combo-dt*.22);
 landingKick=Math.max(0,landingKick-dt*.65);
 const lateral=velocity.dot(right);const targetRoll=clamp(-lateral*.009+(sliding?FEEL.slideCameraTilt:0),-.18,.18);
 const reduced=($('#motion') as HTMLInputElement).checked;const roll=THREE.MathUtils.damp(camera.rotation.z,reduced?0:targetRoll,7,dt);
 const bob=!reduced&&grounded?Math.sin(walkPhase*2)*Math.min(.055,speed*.002):0;
 const crouch=sliding?(gauntletRun?-.52:-.28):0;
 if(shakeAmp>0)shakeAmp=Math.max(0,shakeAmp-dt*2.2);const shake=!reduced&&shakeAmp>0?shakeAmp*shakeAmp:0;
 playerRig.position.set(position.x,position.y-1.7,position.z);
 if(!renderer.xr.isPresenting){camera.position.set(shake?(Math.random()-.5)*shake*.5:0,1.7+crouch+bob+landingKick+(shake?(Math.random()-.5)*shake*.4:0),0);camera.rotation.set(pitch+(shake?(Math.random()-.5)*shake*.05:0),yaw,roll,'YXZ');}
 const targetFov=clamp(baseFov+(reduced?0:speed*FEEL.speedFovScale+(sprint&&grounded?1:0)+(grapple?2:0)+(airDashCarry>0?10*airDashCarry/FEEL.airDashCarryTime:0)+STAGE_FOV[speedStageNow]),75,112);
 camera.fov=THREE.MathUtils.damp(camera.fov,targetFov,5,dt);camera.updateProjectionMatrix();
 if(!renderer.xr.isPresenting)viewModel.position.y=THREE.MathUtils.damp(viewModel.position.y,-.3+(sliding?-.1:0)+Math.sin(walkPhase*2)*Math.min(.025,speed*.0009)+landingKick*.5,10,dt);
 if(!renderer.xr.isPresenting)viewModel.position.x=THREE.MathUtils.damp(viewModel.position.x,.34+Math.sin(walkPhase)*Math.min(.025,speed*.0008),8,dt);
 if(windOscillator&&windGain&&audioContext){const intensity=clamp((speed-FEEL.windStartSpeed)/(FEEL.windFullSpeed-FEEL.windStartSpeed),0,1);windOscillator.frequency.setTargetAtTime(FEEL.windBasePitch+intensity*FEEL.windPitchRange,audioContext.currentTime,.08);windGain.gain.setTargetAtTime(intensity*FEEL.windMaxVolume,audioContext.currentTime,.1);}
 const lineStrength=clamp((speed-FEEL.speedLineStart)/(FEEL.speedLineFull-FEEL.speedLineStart),0,1),showLines=!reduced&&lineStrength>0;
 speedLines.visible=showLines;speedLineMaterial.opacity=showLines?lineStrength*FEEL.speedLineOpacity:0;
 if(showLines){const attr=speedLineGeometry.attributes.position as THREE.BufferAttribute;for(let i=0;i<speedLineCount;i++){const a=i/speedLineCount*Math.PI*2,drift=(walkPhase*FEEL.speedLineDrift+i*.137)%1,r=FEEL.speedLineInnerRadius+drift*FEEL.speedLineRadiusStep,len=FEEL.speedLineBaseLength+lineStrength*FEEL.speedLineMaxLength,dx=Math.cos(a),dy=Math.sin(a);attr.setXYZ(i*2,dx*r,dy*r,FEEL.speedLineDepth);attr.setXYZ(i*2+1,dx*(r+len),dy*(r+len),FEEL.speedLineDepth);}attr.needsUpdate=true;}
 
}
function update(dt:number){
 if(mode!=='playing'&&mode!=='training'&&mode!=='expedition'&&mode!=='trial')return;
 for(let i=visualEffects.length-1;i>=0;i--){const fx=visualEffects[i];fx.life-=dt;if(fx.object.userData.effect==='pulse'){const t=1-fx.life/.48;fx.object.scale.setScalar(.5+t*10);((fx.object as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity=Math.max(0,fx.life/.48);}if(fx.object.userData.effect==='death-burst'){const t=1-fx.life/.42;fx.object.scale.setScalar(1+t*1.7);fx.object.rotation.y+=dt*2.4;fx.object.traverse(o=>{if(o instanceof THREE.Line){(o.material as THREE.LineBasicMaterial).opacity=Math.max(0,fx.life/.42);}else if(o instanceof THREE.Mesh){(o.material as THREE.MeshBasicMaterial).opacity=Math.max(0,fx.life/.42);}});}if(fx.life<=0){scene.remove(fx.object);fx.object.traverse(o=>{if(o instanceof THREE.Mesh||o instanceof THREE.Line){o.geometry.dispose();const mats=Array.isArray(o.material)?o.material:[o.material];mats.forEach(m=>m.dispose());}});visualEffects.splice(i,1);}}
 if(playerShotLife>0){playerShotLife-=dt;if(playerShotLife<=0)playerShot.visible=false;}
 if(muzzleLife>0){muzzleLife-=dt;muzzleFlash.material.opacity=Math.max(0,muzzleLife/.055);if(muzzleLife<=0)muzzleFlash.visible=false;}
 if(noticeTime>0){noticeTime-=dt;if(noticeTime<=0)$('#notice').textContent='';}
 movePlayer(dt);updateLaunchPads(dt);updateEnemies(dt);updateEnemyProjectiles(dt);updatePickups(dt);updateHazard(dt);if(mode==='expedition')updateExpedition(dt);if(mode==='trial')updateTrial(dt);
 if(mode==='playing'&&enemies.every(e=>!e.alive)){if(!sectorClearStarted){sectorClearStarted=true;sectorClearDelay=FEEL.sectorClearSlowMotion;slowMotionRemaining=Math.max(slowMotionRemaining,FEEL.sectorClearSlowMotion);}else if(sectorClearDelay<=0){ui('upgrade');$('#upgrade-summary').textContent='SECTOR '+String(stage).padStart(2,'0')+' CLEARED // CURRENT MODS: DAMAGE '+Math.round((damageBoost-1)*100)+'% · FIRE RATE '+Math.round((fireRateBoost-1)*100)+'% · MAX HP '+maxHp+'.';}}
}
let last=0,acc=0,uiAccumulator=0;
function frame(now:number){
 const dt=Math.min(.05,(now-last)/1000||0);last=now;
 // Online nobody can stop the clock: the pause menu opens over a game that goes on.
 const running=online.playing&&mode==='paused'&&resumeMode==='trial';if(running){keys.clear();rmbHeld=false;mode='trial';}
 if(mode==='playing'||mode==='training'||mode==='expedition'||mode==='trial'){
   updateVRControls(dt);if(hitstopRemaining>0)hitstopRemaining=Math.max(0,hitstopRemaining-dt);else{if(slowMotionRemaining>0)slowMotionRemaining=Math.max(0,slowMotionRemaining-dt);if(sectorClearDelay>0)sectorClearDelay=Math.max(0,sectorClearDelay-dt);const timeScale=slowMotionRemaining>0?FEEL.slowMotionScale:1;acc+=dt*timeScale;let n=0;while(acc>=1/120&&n<8){update(1/120);acc-=1/120;n++;}}
   uiAccumulator+=dt;if(uiAccumulator>=.1){uiAccumulator=0;const boss=enemies.find(e=>e.boss&&e.alive);if(boss){$('#bossbar').classList.remove('hidden');$('#bossfill').style.width=(100*boss.hp/boss.max)+'%';}else $('#bossbar').classList.add('hidden');updateObjective();hud();refreshFastHud();}
 }
 if(running&&mode==='trial')mode='paused';
 if(cine&&!renderer.xr.isPresenting){playerRig.position.set(cine.ex,cine.ey,cine.ez);camera.position.set(0,0,0);camera.up.set(0,1,0);camera.lookAt(cine.tx,cine.ty,cine.tz);if(camera.fov!==62){camera.fov=62;camera.updateProjectionMatrix();}speedLines.visible=false;}
 renderer.render(scene,camera);
}
renderer.setAnimationLoop(frame);
function aim(dx:number,dy:number){const sens=Number(($('#sens') as HTMLInputElement).value)||1;yaw-=dx*.0022*sens;pitch=clamp(pitch-dy*.0022*sens,-1.48,1.48);}
function updateVRControls(dt:number){vrMoveX=0;vrMoveY=0;vrSprint=false;let sprintPress=false,slidePress=false;if(!renderer.xr.isPresenting){vrSlide=false;vrSprintPrev=false;return;}const session=renderer.xr.getSession();for(const source of session?.inputSources??[]){const pad=source.gamepad;if(!pad)continue;const axes=pad.axes,primary=Math.abs(axes[0]||0)+Math.abs(axes[1]||0)>.02?0:2,x=axes[primary]||0,y=axes[primary+1]||0;if(source.handedness==='left'){vrMoveX=Math.abs(x)>.16?x:0;vrMoveY=Math.abs(y)>.16?y:0;sprintPress=!!pad.buttons[3]?.pressed;}if(source.handedness==='right')slidePress=!!pad.buttons[4]?.pressed||!!pad.buttons[3]?.pressed;if(source.handedness==='right'&&Math.abs(x)>.68&&vrTurnCooldown<=0){playerRig.rotation.y-=Math.sign(x)*Math.PI/6;vrTurnCooldown=.28;}}if(sprintPress&&!vrSprintPrev)toggleSprint();vrSprintPrev=sprintPress;if(slidePress&&!vrSlide)freshPress=true;vrSlide=slidePress;vrTurnCooldown=Math.max(0,vrTurnCooldown-dt);}
canvas.addEventListener('click',()=>{if(mode==='playing'||mode==='training'||mode==='expedition'||mode==='trial'){if(document.pointerLockElement!==canvas)canvas.requestPointerLock();}});
document.addEventListener('pointerlockchange',()=>$('#hint').classList.toggle('hidden',document.pointerLockElement===canvas||!(mode==='playing'||mode==='training'||mode==='expedition'||mode==='trial')));
document.addEventListener('mousemove',e=>{if(document.pointerLockElement===canvas)aim(e.movementX,e.movementY);});
document.addEventListener('keydown',e=>{if(e.code==='Escape'){if(mode==='playing'||mode==='training'||mode==='expedition'||mode==='trial'){resumeMode=mode;ui('paused');}else if(mode==='paused')ui(resumeMode);return;}keys.add(e.code);if(e.repeat)return;arenaKey=true;if(mode==='trial-result'&&raceRun&&(e.code==='Enter'||e.code==='NumpadEnter'||e.code==='KeyR')&&performance.now()-resultAt>500){e.preventDefault();document.querySelector<HTMLButtonElement>('#trial-result [data-action="retry-trial"]')!.click();return;}if(e.code==='Space'){e.preventDefault();jumpBuffer=FEEL.jumpBufferTime;freshPress=true;}if(e.code==='KeyE'&&slideMode())freshPress=true;if((e.code==='ShiftLeft'||e.code==='ShiftRight')&&(mode==='playing'||mode==='training'||mode==='expedition'||mode==='trial'))toggleSprint();if(mode==='trial'&&gauntletRun&&e.code==='KeyC')airDash();if(mode==='trial'&&raceRun&&race?.fight&&e.code==='KeyQ')arenaPulseQueued=true;if(mode==='trial'&&raceRun&&race?.fight){if(e.code==='KeyF')arenaGearQueued=true;const digit=/^(?:Digit|Numpad)([1-4])$/.exec(e.code);if(digit)arenaDigit=Number(digit[1]);}if(e.code==='KeyR')reload();if(e.code==='Digit1'||e.code==='Numpad1')weapon='ARC';if(e.code==='Digit2'||e.code==='Numpad2')weapon='BREACH';if(e.code==='Digit3'||e.code==='Numpad3')weapon='RAIL';hud();});
document.addEventListener('keyup',e=>keys.delete(e.code));document.addEventListener('mousedown',e=>{arenaKey=true;if(e.button===0&&document.pointerLockElement===canvas){if(raceRun)arenaPulseQueued=!!race?.fight;else shoot();}if(e.button===2){rmbHeld=true;if(slideMode())freshPress=true;}});document.addEventListener('mouseup',e=>{if(e.button===2)rmbHeld=false;});document.addEventListener('contextmenu',e=>{if(mode==='playing'||mode==='training'||mode==='expedition'||mode==='trial')e.preventDefault();});document.addEventListener('visibilitychange',()=>{if(document.hidden&&(mode==='playing'||mode==='training'||mode==='expedition'||mode==='trial')){resumeMode=mode;ui('paused');}});
window.addEventListener('resize',()=>{camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();renderer.setSize(innerWidth,innerHeight);});
document.querySelectorAll<HTMLButtonElement>('[data-difficulty]').forEach(b=>b.addEventListener('click',e=>{e.stopPropagation();setShowdownDifficulty(b.dataset.difficulty as BotDifficulty);}));setShowdownDifficulty(showdownDifficulty);
document.querySelectorAll<HTMLButtonElement>('[data-action]').forEach(b=>b.addEventListener('click',()=>{const a=b.dataset.action;if(a==='play')startExpedition();if(a==='showdown')playShowdown('showdown');if(a==='arena-practice')playShowdown('practice');if(a==='arena-dummy')startArena('dummy');if(a==='howto'){afterHowTo='showdown';howToSeen();startArena('howto');}if(a==='offer-howto'){howToSeen();startArena('howto');}if(a==='offer-skip'){howToSeen();playShowdown(afterHowTo);}if(a==='gauntlet')startGauntlet();if(a==='trial')startTrial();if(a==='online'){ui('online');online.onChange();}if(a==='online-host')void online.host();if(a==='online-copy')copyInvite();if(a==='online-ready')online.setReady();if(a==='online-bot')startShowdown();if(a==='online-back'){online.leave();online.onChange();ui('menu');}if(a==='retry-trial'){if(raceRun&&online.match)online.setReady();else if(raceRun){relock();if(arenaKind==='howto')playShowdown(afterHowTo);else if(arenaKind)startArena(arenaKind);else startShowdown();}else if(gauntletRun)startGauntlet();else startTrial();}if(a==='next-expedition')startExpedition(false);if(a==='daily')startExpedition(true);if(a==='training')start(true);if(a==='resume')ui(resumeMode);if(a==='restart'){if(online.playing&&online.match)ui(resumeMode);else if(raceRun){if(arenaKind)startArena(arenaKind);else startShowdown();}else if(gauntletRun)startGauntlet();else if(lastRunWasTrial)startTrial();else if(lastRunWasExpedition)startExpedition(lastRunWasDailyExpedition,currentExpeditionSeed);else start(trainingRun,dailySession);}if(a==='retry'){if(raceRun)startShowdown();else if(gauntletRun)startGauntlet();else if(lastRunWasTrial)startTrial();else if(lastRunWasExpedition)startExpedition(lastRunWasDailyExpedition,currentExpeditionSeed);else start(trainingRun,dailySession);}if(a==='upgrade-damage')nextStage('damage');if(a==='upgrade-fire')nextStage('fire');if(a==='upgrade-health')nextStage('health');if(a==='upgrade-ability')nextStage('ability');if(a==='menu'){if(online.match)online.leave();clearTrialCourse();ui('menu');}if(a==='settings'){settingsReturn=mode;ui('settings');}if(a==='settings-back'){baseFov=Number(($('#fov') as HTMLInputElement).value);camera.fov=baseFov;camera.updateProjectionMatrix();localStorage.setItem('flowstate-settings-v1',JSON.stringify({sens:($('#sens') as HTMLInputElement).value,fov:baseFov,quality:($('#quality') as HTMLSelectElement).value,motion:($('#motion') as HTMLInputElement).checked}));ui(settingsReturn);}if(a==='modes')ui('modes');if(a==='archive'){renderArchive();ui('archive');}if(a==='research'){renderResearch();ui('research');}if(a==='stats'){const rows=[['RUNS',save.runs],['BEST STAGE',save.highestStage],['BEST SCORE',save.highestScore],['TOTAL KILLS',save.kills],['DISTANCE',save.distance+' m'],['BEST COMBO','x'+save.longestCombo.toFixed(1)],['TOP SPEED',save.highestSpeed.toFixed(1)+' m/s'],['BOSSES',save.bossesDefeated]];$('#statgrid').innerHTML=rows.map(([k,v])=>'<div class="stat"><small>'+k+'</small><b>'+v+'</b></div>').join('');ui('stats');}}));
$('#research-modules-list').addEventListener('click',event=>{const button=(event.target as HTMLElement).closest<HTMLButtonElement>('[data-module-purchase]');if(button)purchaseResearchModule(button.dataset.modulePurchase||'');});
function applyGraphicsQuality(q:string){
 const pixelCap=q==='low'?1:1.25; // hard cap for old desktop GPUs and Quest Browser
 renderer.setPixelRatio(Math.min(devicePixelRatio,pixelCap));
 renderer.shadowMap.enabled=false; // shadows stay off on every preset
 const shadowSize=q==='high'?1536:1024;
 sun.shadow.mapSize.set(shadowSize,shadowSize);sun.shadow.needsUpdate=true;
}
($('#quality') as HTMLSelectElement).addEventListener('change',e=>applyGraphicsQuality((e.target as HTMLSelectElement).value));
try{const pref=JSON.parse(localStorage.getItem('flowstate-settings-v1')||'{}');if(pref.sens)($('#sens') as HTMLInputElement).value=String(pref.sens);if(pref.fov){baseFov=Number(pref.fov);camera.fov=baseFov;camera.updateProjectionMatrix();($('#fov') as HTMLInputElement).value=String(baseFov);}const memory=(navigator as Navigator&{deviceMemory?:number}).deviceMemory||8;const recommended=(navigator.hardwareConcurrency||8)<=4||memory<=4?'low':'medium';const quality=pref.quality||recommended;($('#quality') as HTMLSelectElement).value=quality;applyGraphicsQuality(quality);if(pref.motion!==undefined)($('#motion') as HTMLInputElement).checked=!!pref.motion;}catch{}
// Dev-only hook for automated headless course runs (stripped from production builds).
if(import.meta.env.DEV){const debug={state:()=>({mode,enemies:enemies.length,sprintOn,stage:speedStageNow,perfects:perfectCount,rampGrade,x:position.x,y:position.y,z:position.z,vx:velocity.x,vy:velocity.y,vz:velocity.z,grounded,coyote,airJumps,jumpBuffer,wasGrounded,sliding,ability,grapple:!!grapple,yaw,online:{state:online.state,code:online.code,error:online.error,ready:online.ready,playing:online.playing,rtt:online.match?.rtt??0,delay:online.match?.delay??0},race:race?{net:!!(race.fight?race.fight.net:race.net),state:race.state,time:race.time,difficulty:race.difficulty,gates:race.player.gates,progress:race.player.progress,finished:race.player.finished,playerTime:race.player.time,rivalGates:race.rival.gates,rivalProgress:race.rival.progress,rivalFinished:race.rival.finished,rivalTime:race.rival.time,rivalRespawns:race.rival.respawns,rivalPerfects:race.bot.body.perfects,rivalSpeed:Math.hypot(race.bot.body.velocity.x,race.bot.body.velocity.z),bumps:race.bumps,cue:race.cue,rivalFlash:race.rivalFlash,rivalProjected:race.rivalProjected,shake:shakeAmp,rivalSlots:race.bot.body.sliding,rival:{x:race.bot.body.position.x,y:race.bot.body.position.y,z:race.bot.body.position.z},arena:race.fight?{state:race.fight.state,time:race.fight.time,score:[race.fight.player.score,race.fight.rival.score],falls:[race.fight.player.falls,race.fight.rival.falls],alive:[race.fight.player.alive,race.fight.rival.alive],broken:[...race.fight.broken],warn:[...race.fight.warn],missions:race.fight.missions?.map(m=>({kind:m.kind,real:m.real,progress:m.progress,carrying:m.carrying,stolen:m.stolen,nodes:m.nodes.map(n=>[n.zone,n.x,n.top,n.z])}))??null,plan:race.fight.bot.plan,occupied:[...race.fight.occupied],alarm:race.fight.alarm,howTo:race.fight.howTo?{...race.fight.howTo}:null,winner:race.fight.winner,setup:race.fight.setup?{...race.fight.setup}:null,gear:race.fight.gear.map(g=>({kind:g.kind,cd:g.cd,life:g.life,x:g.x,z:g.z})),hidden:[...race.fight.hidden],jammed:[...race.fight.jammed],reveal:race.fight.reveal?{index:race.fight.reveal.index,moments:race.fight.reveal.moments}:null,seen:race.fight.seen.map(v=>[v.x,v.z]),breaks:race.fight.breaks,pulseCd:race.fight.player.pulseCd,stun:playerStun,dashLock:playerDashLock,dashCd:airDashCooldown,airJumps,bot:{x:race.fight.bot.body.position.x,y:race.fight.bot.body.position.y,z:race.fight.bot.body.position.z}}:null}:null,time:gauntlet?.time??0,checkpoint:gauntlet?.checkpoint??0,respawns:gauntlet?.respawns??0,started:gauntlet?.started??false,title:$('#objective-title').textContent,copy:$('#objective-copy').textContent,abilityText:$('#ability').textContent,notice:$('#notice').textContent}),setView:(y:number,p:number)=>{yaw=y;pitch=p;},teleport:(x:number,y:number,z:number)=>{position.set(x,y,z);velocity.set(0,0,0);lastSafePosition.copy(position);}};(window as unknown as {__flowstate:unknown}).__flowstate=debug;
 // DOM bridge so isolated-world automation can drive it: set data-fs-cmd, dispatch 'fs-cmd', read data-fs-out.
 document.addEventListener('fs-cmd',()=>{const cmd=JSON.parse(document.body.dataset.fsCmd||'{}');if(cmd.view)debug.setView(cmd.view[0],cmd.view[1]);if(cmd.teleport)debug.teleport(cmd.teleport[0],cmd.teleport[1],cmd.teleport[2]);if(cmd.vel)velocity.set(cmd.vel[0],cmd.vel[1],cmd.vel[2]);if(cmd.arena&&race&&!race.fight)skipToArena(race,raceHost);if(race?.fight){const f=race.fight;if(typeof cmd.fightTime==='number'){f.time=cmd.fightTime;if(f.state==='intro'||f.state==='ready'||f.state==='countdown'){f.markers?.setVisible(true);f.state='countdown';f.clock=3;}}if(cmd.pulse)arenaPulseQueued=true;if(cmd.gear){const g=f.gear[cmd.gear.who??0];if(cmd.gear.kind)g.kind=cmd.gear.kind;g.cd=0;if(cmd.gear.use){if(cmd.gear.who)f.bot.wantGear=true;else arenaGearQueued=true;}}if(cmd.setupBy!==undefined&&f.setup)f.setup.winner=cmd.setupBy;if(cmd.mission&&f.missions){const m=f.missions[cmd.mission.who??0];if(cmd.mission.kind)m.kind=cmd.mission.kind;if(cmd.mission.progress!==undefined)m.progress=cmd.mission.progress;}if(cmd.botAt)f.bot.place(cmd.botAt[0],cmd.botAt[1],cmd.botAt[2],cmd.botAt[3]??0);if(cmd.botFreeze!==undefined)f.bot.frozen=!!cmd.botFreeze;if(cmd.hitMe){velocity.set(cmd.hitMe[0],cmd.hitMe[1],cmd.hitMe[2]);grounded=false;coyote=0;airJumps=1;raceHost.stun?.(.45,cmd.hitMe[3]??.75);}}document.body.dataset.fsOut=JSON.stringify(debug.state());});}
arenaInit();
function arenaInit(){mode='menu';buildArena();ui('menu');const code=cleanCode(new URLSearchParams(location.search).get('join')||'');if(code){history.replaceState(null,'',location.pathname);ui('online');void online.join(code);}}


