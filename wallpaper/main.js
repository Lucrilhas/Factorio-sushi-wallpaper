(() => {
  "use strict";

  const canvas = document.getElementById("wallpaper-canvas");
  const ctx = canvas.getContext("2d", { alpha: false });
  const statusBanner = document.getElementById("status-banner");
  const debugPanel = document.getElementById("debug-panel");

  const TWO_PI = Math.PI * 2;
  const BASE_ICON_PX = 52; // Visual baseline at icon_scale = 1.0

  // Runtime configuration matching wallpaper/project.json defaults
  const config = {
    preset: "popular_base",
    customFilter: "circuit, gear, holmium, science",
    itemCount: 250,
    speed: 1.0,
    iconScale: 1.0,
    motionMode: "elliptical", // "elliptical" | "drift" | "vortex"
    flipXMode: "none", // "none" | "mixed" | "all"
    mouseInteraction: true,
    mouseStrength: 1.0,
    bgColor: "#000000",
    fpsLimit: 0, // 0 = native monitor refresh rate (set by WE applyGeneralProperties)
  };

  const state = {
    width: window.innerWidth,
    height: window.innerHeight,
    dpr: Math.min(window.devicePixelRatio || 1, 2),
    atlases: [],
    allItems: [],
    activePool: [],
    particles: [],
    paused: false,
    runningInWE: false,
    rafId: null,
    lastFrameMs: 0,
    lastRenderMs: 0,
    simTime: 0,
    mouse: {
      x: -9999,
      y: -9999,
      active: false,
    },
    fpsSamples: 0,
    fpsClock: 0,
    displayedFps: 60,
  };

  // --- Utilities ---

  function showBanner(html) {
    statusBanner.innerHTML = html;
    statusBanner.classList.remove("hidden");
  }

  function hideBanner() {
    statusBanner.classList.add("hidden");
  }

  function clamp(val, min, max) {
    return val < min ? min : val > max ? max : val;
  }

  function randRange(min, max) {
    return min + Math.random() * (max - min);
  }

  function parseWEColor(value) {
    if (typeof value !== "string") return "#000000";
    const trimmed = value.trim();
    if (trimmed.startsWith("#")) return trimmed;
    const parts = trimmed.split(/\s+/).map(Number);
    if (parts.length >= 3 && parts.every((n) => Number.isFinite(n))) {
      const r = clamp(Math.round(parts[0] * 255), 0, 255);
      const g = clamp(Math.round(parts[1] * 255), 0, 255);
      const b = clamp(Math.round(parts[2] * 255), 0, 255);
      return `rgb(${r}, ${g}, ${b})`;
    }
    return "#000000";
  }

  function rgbStringToHex(color) {
    if (color.startsWith("#")) return color;
    const match = color.match(/\d+/g);
    if (!match || match.length < 3) return "#000000";
    return (
      "#" +
      match
        .slice(0, 3)
        .map((n) => clamp(parseInt(n, 10), 0, 255).toString(16).padStart(2, "0"))
        .join("")
    );
  }

  // --- Canvas sizing ---

  function resizeCanvas() {
    state.width = Math.max(1, window.innerWidth);
    state.height = Math.max(1, window.innerHeight);
    state.dpr = Math.min(window.devicePixelRatio || 1, 2);

    canvas.width = Math.floor(state.width * state.dpr);
    canvas.height = Math.floor(state.height * state.dpr);
    ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";

    if (state.particles.length > 0) {
      redistributeAnchors();
    }
  }

  // --- Filtering & Presets ---

  function computeActivePool() {
    const all = state.allItems;
    if (!all.length) return [];

    if (config.preset === "all") {
      return all;
    }

    if (config.preset === "custom") {
      const rawTerms = config.customFilter
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);

      if (rawTerms.length === 0) {
        return all;
      }

      const matched = all.filter((item) => {
        const id = item.id.toLowerCase();
        const src = item.source.toLowerCase();
        return rawTerms.some((term) => id.includes(term) || src === term);
      });

      return matched.length > 0 ? matched : all;
    }

    const filtered = all.filter(
      (item) => Array.isArray(item.presets) && item.presets.includes(config.preset)
    );
    return filtered.length > 0 ? filtered : all;
  }

  function shuffleArray(arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy;
  }

  // --- Particle Creation & Layout ---

  function createParticle(item, slotX, slotY, depth) {
    const minDim = Math.min(state.width, state.height);
    const orbitBase = minDim * randRange(0.055, 0.145) * (0.65 + depth * 0.5);
    const aspect = randRange(0.55, 1.0);
    const dir = Math.random() < 0.8 ? 1 : -1;

    // Vortex parameters (normalized 0..1 radius mapped to viewport semi-axes so items stay onscreen)
    const vortexNormR = Math.sqrt(randRange(0.006, 1.0));
    const vortexAngle = Math.random() * TWO_PI;

    // Drift parameters
    const driftAngle = Math.random() * TWO_PI;
    const driftSpeed = randRange(22, 68) * (0.55 + depth * 0.65);

    return {
      item,
      depth, // 0.45..1.0 (back to front)
      alpha: 0.48 + depth * 0.52,
      scaleJitter: randRange(0.84, 1.16) * (0.62 + depth * 0.48),
      randomFlipX: Math.random() < 0.5,

      // Stratified normalized anchor (0..1) so resize preserves balance
      normX: slotX,
      normY: slotY,
      anchorX: 0,
      anchorY: 0,

      // Elliptical Orbit mode
      rx: orbitBase,
      ry: orbitBase * aspect,
      tilt: randRange(-0.7, 0.7),
      phase: Math.random() * TWO_PI,
      omega: dir * randRange(0.45, 1.25) * (0.65 + depth * 0.5),
      wobblePhase: Math.random() * TWO_PI,
      wobbleRate: randRange(0.25, 0.65),

      // Free Drift mode
      driftX: Math.random() * (state.width + 160) - 80,
      driftY: Math.random() * (state.height + 160) - 80,
      vx: Math.cos(driftAngle) * driftSpeed,
      vy: Math.sin(driftAngle) * driftSpeed,
      driftSwayPhase: Math.random() * TWO_PI,

      // Vortex mode
      vortexNormR,
      vortexAngle,
      vortexOmega:
        (0.18 + 0.58 * (1 - vortexNormR)) * randRange(0.84, 1.16),
      vortexWavePhase: Math.random() * TWO_PI,

      // Interactive mouse repulsion offset & velocity
      pushX: 0,
      pushY: 0,
      pushVx: 0,
      pushVy: 0,

      // Last rendered position
      x: 0,
      y: 0,
    };
  }

  function redistributeAnchors() {
    const marginX = Math.max(70, state.width * 0.08);
    const marginY = Math.max(70, state.height * 0.08);
    const spanX = state.width + marginX * 2;
    const spanY = state.height + marginY * 2;

    for (let i = 0; i < state.particles.length; i++) {
      const p = state.particles[i];
      p.anchorX = p.normX * spanX - marginX;
      p.anchorY = p.normY * spanY - marginY;
    }
  }

  function rebuildParticles(preservePoolOnly = false) {
    state.activePool = computeActivePool();
    const pool = state.activePool;
    if (!pool.length) {
      state.particles = [];
      return;
    }

    const targetCount = clamp(Math.round(config.itemCount), 10, 2000);

    // Build a balanced shuffled bag so every icon in the preset appears evenly
    let bag = [];
    const nextItem = () => {
      if (bag.length === 0) bag = shuffleArray(pool);
      return bag.pop();
    };

    if (preservePoolOnly && state.particles.length === targetCount) {
      for (let i = 0; i < state.particles.length; i++) {
        state.particles[i].item = nextItem();
      }
      return;
    }

    // Stratified grid for even full-viewport coverage without clumps or edge gaps
    const aspect = state.width / Math.max(1, state.height);
    const cols = Math.max(1, Math.round(Math.sqrt(targetCount * aspect)));
    const rows = Math.max(1, Math.ceil(targetCount / cols));
    const slots = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const nx = (c + randRange(0.1, 0.9)) / cols;
        const ny = (r + randRange(0.1, 0.9)) / rows;
        slots.push([nx, ny]);
      }
    }
    const shuffledSlots = shuffleArray(slots);

    const particles = [];
    for (let i = 0; i < targetCount; i++) {
      const slot = shuffledSlots[i % shuffledSlots.length];
      const depth = randRange(0.45, 1.0);
      particles.push(createParticle(nextItem(), slot[0], slot[1], depth));
    }

    // Sort back-to-front by depth for clean natural layering
    particles.sort((a, b) => a.depth - b.depth);
    state.particles = particles;
    redistributeAnchors();
  }

  // --- Simulation & Rendering ---

  function stepAndRender(dt) {
    const w = state.width;
    const h = state.height;
    const cx = w * 0.5;
    const cy = h * 0.5;
    const speed = config.speed;
    const mode = config.motionMode;
    const flipXMode = config.flipXMode;
    const baseSize = BASE_ICON_PX * config.iconScale;
    const mouseEnabled = config.mouseInteraction && state.mouse.active;
    const mouseX = state.mouse.x;
    const mouseY = state.mouse.y;
    const mouseRadius = 150 + config.mouseStrength * 35;
    const mouseRadiusSq = mouseRadius * mouseRadius;
    const mouseForce = 1100 * config.mouseStrength;

    state.simTime += dt * speed;
    const t = state.simTime;

    // Clear background
    ctx.globalAlpha = 1;
    ctx.fillStyle = config.bgColor;
    ctx.fillRect(0, 0, w, h);

    const wrapMargin = Math.max(80, baseSize * 1.6);
    const vortexMaxRx = Math.max(40, cx - baseSize * 0.35);
    const vortexMaxRy = Math.max(40, cy - baseSize * 0.35);
    const springK = 14;
    const damping = Math.exp(-5.5 * dt);

    const particles = state.particles;
    const atlases = state.atlases;

    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      let baseX;
      let baseY;

      if (mode === "elliptical") {
        const angle = p.phase + t * p.omega;
        const wobble = 1 + 0.14 * Math.sin(p.wobblePhase + t * p.wobbleRate);
        const ex = Math.cos(angle) * p.rx * wobble;
        const ey = Math.sin(angle) * p.ry * wobble;
        const cosT = Math.cos(p.tilt);
        const sinT = Math.sin(p.tilt);
        baseX = p.anchorX + (ex * cosT - ey * sinT);
        baseY = p.anchorY + (ex * sinT + ey * cosT);
      } else if (mode === "drift") {
        const sway = Math.sin(t * 0.9 + p.driftSwayPhase) * 14;
        p.driftX += (p.vx * speed + sway * 0.35) * dt;
        p.driftY += (p.vy * speed + Math.cos(t * 0.8 + p.driftSwayPhase) * 8) * dt;

        if (p.driftX < -wrapMargin) p.driftX += w + wrapMargin * 2;
        else if (p.driftX > w + wrapMargin) p.driftX -= w + wrapMargin * 2;

        if (p.driftY < -wrapMargin) p.driftY += h + wrapMargin * 2;
        else if (p.driftY > h + wrapMargin) p.driftY -= h + wrapMargin * 2;

        baseX = p.driftX;
        baseY = p.driftY;
      } else {
        // Vortex / Spiral fitted cleanly inside viewport bounds
        const angle = p.vortexAngle + t * p.vortexOmega;
        const breathe = 1 + 0.035 * Math.sin(t * 0.85 + p.vortexWavePhase);
        const rNorm = p.vortexNormR * breathe;
        baseX = cx + Math.cos(angle) * vortexMaxRx * rNorm;
        baseY = cy + Math.sin(angle) * vortexMaxRy * rNorm;
      }

      // Smooth spring-damped mouse repulsion
      if (mouseEnabled) {
        const curX = baseX + p.pushX;
        const curY = baseY + p.pushY;
        const dx = curX - mouseX;
        const dy = curY - mouseY;
        const distSq = dx * dx + dy * dy;
        if (distSq < mouseRadiusSq && distSq > 0.01) {
          const dist = Math.sqrt(distSq);
          const falloff = 1 - dist / mouseRadius;
          const accel = falloff * falloff * mouseForce;
          p.pushVx += (dx / dist) * accel * dt;
          p.pushVy += (dy / dist) * accel * dt;
        }
      }

      if (
        p.pushX !== 0 ||
        p.pushY !== 0 ||
        p.pushVx !== 0 ||
        p.pushVy !== 0
      ) {
        p.pushVx = (p.pushVx - p.pushX * springK * dt) * damping;
        p.pushVy = (p.pushVy - p.pushY * springK * dt) * damping;
        p.pushX += p.pushVx * dt;
        p.pushY += p.pushVy * dt;

        if (
          Math.abs(p.pushX) < 0.05 &&
          Math.abs(p.pushY) < 0.05 &&
          Math.abs(p.pushVx) < 0.05 &&
          Math.abs(p.pushVy) < 0.05
        ) {
          p.pushX = 0;
          p.pushY = 0;
          p.pushVx = 0;
          p.pushVy = 0;
        }
      }

      const drawX = baseX + p.pushX;
      const drawY = baseY + p.pushY;
      p.x = drawX;
      p.y = drawY;

      const size = baseSize * p.scaleJitter;
      const half = size * 0.5;

      // Frustum cull offscreen sprites
      if (
        drawX + half < 0 ||
        drawX - half > w ||
        drawY + half < 0 ||
        drawY - half > h
      ) {
        continue;
      }

      const item = p.item;
      const atlasImg = atlases[item.atlas];
      if (!atlasImg) continue;

      const shouldFlipX =
        flipXMode === "all" || (flipXMode === "mixed" && p.randomFlipX);

      ctx.globalAlpha = p.alpha;
      if (shouldFlipX) {
        ctx.save();
        ctx.translate(drawX, drawY);
        ctx.scale(-1, 1);
        ctx.drawImage(
          atlasImg,
          item.x,
          item.y,
          item.w,
          item.h,
          -half,
          -half,
          size,
          size
        );
        ctx.restore();
      } else {
        ctx.drawImage(
          atlasImg,
          item.x,
          item.y,
          item.w,
          item.h,
          drawX - half,
          drawY - half,
          size,
          size
        );
      }
    }

    ctx.globalAlpha = 1;
  }

  function frameLoop(now) {
    if (state.paused) {
      state.rafId = null;
      return;
    }

    state.rafId = requestAnimationFrame(frameLoop);

    // Optional FPS limit from Wallpaper Engine general properties
    if (config.fpsLimit > 0 && state.lastRenderMs > 0) {
      const minInterval = 1000 / config.fpsLimit;
      if (now - state.lastRenderMs < minInterval - 0.5) {
        return;
      }
    }

    const dt =
      state.lastFrameMs > 0
        ? Math.min((now - state.lastFrameMs) / 1000, 0.05)
        : 1 / 60;
    state.lastFrameMs = now;
    state.lastRenderMs = now;

    stepAndRender(dt);

    // Update FPS readout for local browser preview
    if (!state.runningInWE) {
      state.fpsSamples += 1;
      if (now - state.fpsClock >= 500) {
        state.displayedFps = Math.round(
          (state.fpsSamples * 1000) / Math.max(1, now - state.fpsClock)
        );
        state.fpsSamples = 0;
        state.fpsClock = now;
        updateDebugStats();
      }
    }
  }

  function startLoop() {
    if (state.paused || state.rafId !== null) return;
    state.lastFrameMs = performance.now();
    state.lastRenderMs = 0;
    state.rafId = requestAnimationFrame(frameLoop);
  }

  function stopLoop() {
    if (state.rafId !== null) {
      cancelAnimationFrame(state.rafId);
      state.rafId = null;
    }
  }

  // --- Wallpaper Engine Property Listener ---

  function applyBackgroundColor(colorStr) {
    config.bgColor = colorStr;
    document.documentElement.style.backgroundColor = colorStr;
    document.body.style.backgroundColor = colorStr;
  }

  window.wallpaperPropertyListener = {
    applyUserProperties(properties) {
      // Wallpaper Engine actively invokes this callback -> hide browser preview UI
      if (!state.runningInWE) {
        state.runningInWE = true;
        debugPanel.classList.add("hidden");
      }

      let poolChanged = false;
      let countChanged = false;

      if (properties.preset) {
        config.preset = properties.preset.value;
        poolChanged = true;
      }
      if (properties.custom_filter) {
        config.customFilter = String(properties.custom_filter.value || "");
        if (config.preset === "custom") poolChanged = true;
      }
      if (properties.item_count) {
        config.itemCount = clamp(Number(properties.item_count.value) || 250, 50, 2000);
        countChanged = true;
      }
      if (properties.speed) {
        config.speed = clamp(Number(properties.speed.value) || 1.0, 0.1, 3.0);
      }
      if (properties.icon_scale) {
        config.iconScale = clamp(Number(properties.icon_scale.value) || 1.0, 0.4, 2.0);
      }
      if (properties.motion_mode) {
        config.motionMode = properties.motion_mode.value || "elliptical";
      }
      if (properties.flip_x_mode) {
        config.flipXMode = properties.flip_x_mode.value || "none";
      }
      if (properties.mouse_interaction) {
        config.mouseInteraction = Boolean(properties.mouse_interaction.value);
      }
      if (properties.mouse_strength) {
        config.mouseStrength = clamp(Number(properties.mouse_strength.value) || 1.0, 0.2, 3.0);
      }
      if (properties.bg_color) {
        applyBackgroundColor(parseWEColor(properties.bg_color.value));
      }

      if (countChanged) {
        rebuildParticles(false);
      } else if (poolChanged) {
        rebuildParticles(true);
      }
    },

    applyGeneralProperties(properties) {
      if (properties.fps !== undefined) {
        const fps = Number(properties.fps);
        config.fpsLimit = Number.isFinite(fps) && fps > 0 ? fps : 0;
      }
    },

    setPaused(isPaused) {
      state.paused = Boolean(isPaused);
      if (state.paused) {
        stopLoop();
      } else {
        startLoop();
      }
    },
  };

  // --- Local Browser Preview UI ---

  const ui = {
    stats: document.getElementById("debug-stats"),
    toggle: document.getElementById("debug-toggle"),
    preset: document.getElementById("ctrl-preset"),
    customRow: document.getElementById("ctrl-custom-row"),
    customFilter: document.getElementById("ctrl-custom-filter"),
    itemCount: document.getElementById("ctrl-item-count"),
    valItemCount: document.getElementById("val-item-count"),
    speed: document.getElementById("ctrl-speed"),
    valSpeed: document.getElementById("val-speed"),
    iconScale: document.getElementById("ctrl-icon-scale"),
    valIconScale: document.getElementById("val-icon-scale"),
    motionMode: document.getElementById("ctrl-motion-mode"),
    flipXMode: document.getElementById("ctrl-flip-x-mode"),
    mouseInteraction: document.getElementById("ctrl-mouse-interaction"),
    mouseStrengthRow: document.getElementById("ctrl-mouse-strength-row"),
    mouseStrength: document.getElementById("ctrl-mouse-strength"),
    valMouseStrength: document.getElementById("val-mouse-strength"),
    bgColor: document.getElementById("ctrl-bg-color"),
  };

  function updateDebugStats() {
    if (!ui.stats) return;
    ui.stats.textContent = `${state.displayedFps} FPS · ${state.activePool.length} types`;
  }

  function syncDebugUI() {
    ui.preset.value = config.preset;
    ui.customRow.classList.toggle("hidden", config.preset !== "custom");
    ui.customFilter.value = config.customFilter;
    ui.itemCount.value = String(config.itemCount);
    ui.valItemCount.textContent = String(config.itemCount);
    ui.speed.value = String(config.speed);
    ui.valSpeed.textContent = `${config.speed.toFixed(1)}x`;
    ui.iconScale.value = String(config.iconScale);
    ui.valIconScale.textContent = `${config.iconScale.toFixed(2)}x`;
    ui.motionMode.value = config.motionMode;
    ui.flipXMode.value = config.flipXMode;
    ui.mouseInteraction.checked = config.mouseInteraction;
    ui.mouseStrengthRow.classList.toggle("hidden", !config.mouseInteraction);
    ui.mouseStrength.value = String(config.mouseStrength);
    ui.valMouseStrength.textContent = `${config.mouseStrength.toFixed(1)}x`;
    ui.bgColor.value = rgbStringToHex(config.bgColor);
    updateDebugStats();
  }

  function initDebugControls() {
    const params = new URLSearchParams(window.location.search);

    // Apply optional URL parameters for scripted testing / preview capture
    if (params.get("preset")) config.preset = params.get("preset");
    if (params.get("filter")) config.customFilter = params.get("filter");
    if (params.get("mode")) config.motionMode = params.get("mode");
    if (params.get("mirror")) config.flipXMode = params.get("mirror");
    if (params.get("count")) config.itemCount = clamp(Number(params.get("count")) || 250, 50, 2000);
    if (params.get("scale")) config.iconScale = clamp(Number(params.get("scale")) || 1.0, 0.4, 2.0);

    if (params.get("preview") === "0" || typeof window.wallpaperRegisterAudioListener === "function") {
      return;
    }

    debugPanel.classList.remove("hidden");
    syncDebugUI();

    ui.toggle.addEventListener("click", () => {
      const collapsed = debugPanel.classList.toggle("collapsed");
      ui.toggle.textContent = collapsed ? "Show" : "Hide";
    });

    ui.preset.addEventListener("change", () => {
      config.preset = ui.preset.value;
      ui.customRow.classList.toggle("hidden", config.preset !== "custom");
      rebuildParticles(true);
      updateDebugStats();
    });

    ui.customFilter.addEventListener("input", () => {
      config.customFilter = ui.customFilter.value;
      if (config.preset === "custom") {
        rebuildParticles(true);
        updateDebugStats();
      }
    });

    ui.itemCount.addEventListener("input", () => {
      config.itemCount = Number(ui.itemCount.value);
      ui.valItemCount.textContent = String(config.itemCount);
      rebuildParticles(false);
    });

    ui.speed.addEventListener("input", () => {
      config.speed = Number(ui.speed.value);
      ui.valSpeed.textContent = `${config.speed.toFixed(1)}x`;
    });

    ui.iconScale.addEventListener("input", () => {
      config.iconScale = Number(ui.iconScale.value);
      ui.valIconScale.textContent = `${config.iconScale.toFixed(2)}x`;
    });

    ui.motionMode.addEventListener("change", () => {
      config.motionMode = ui.motionMode.value;
    });

    ui.flipXMode.addEventListener("change", () => {
      config.flipXMode = ui.flipXMode.value;
    });

    ui.mouseInteraction.addEventListener("change", () => {
      config.mouseInteraction = ui.mouseInteraction.checked;
      ui.mouseStrengthRow.classList.toggle("hidden", !config.mouseInteraction);
    });

    ui.mouseStrength.addEventListener("input", () => {
      config.mouseStrength = Number(ui.mouseStrength.value);
      ui.valMouseStrength.textContent = `${config.mouseStrength.toFixed(1)}x`;
    });

    ui.bgColor.addEventListener("input", () => {
      applyBackgroundColor(ui.bgColor.value);
    });
  }

  // --- Events ---

  window.addEventListener("resize", resizeCanvas);

  window.addEventListener("mousemove", (e) => {
    state.mouse.x = e.clientX;
    state.mouse.y = e.clientY;
    state.mouse.active = true;
  });

  window.addEventListener("mouseleave", () => {
    state.mouse.active = false;
  });

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      stopLoop();
    } else if (!state.paused) {
      startLoop();
    }
  });

  // --- Bootstrap ---

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error(`Failed to load atlas: ${src}`));
      img.src = src;
    });
  }

  async function init() {
    resizeCanvas();

    const manifest = window.FACTORIO_MANIFEST;
    if (!manifest || !Array.isArray(manifest.atlases) || !Array.isArray(manifest.items)) {
      showBanner(
        "<strong>Factorio icon atlas not found.</strong><br>Run the preparation script first to extract sprites from your local Factorio installation:<br><code>python scripts/prepare_icons.py</code>"
      );
      return;
    }

    try {
      state.atlases = await Promise.all(manifest.atlases.map(loadImage));
      state.allItems = manifest.items;
      hideBanner();
      initDebugControls();
      rebuildParticles(false);
      updateDebugStats();
      startLoop();
    } catch (err) {
      console.error(err);
      showBanner(
        `<strong>Failed to load sprite atlas.</strong><br>${String(err.message || err)}`
      );
    }
  }

  init();
})();
