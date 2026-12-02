function createHighway() {
    let canvas, ctx, ws;
    let chartTime = 0;
    let currentTime = 0;
    let avOffsetSec = 0;
    let animFrame = null;
    let _connectOpts = {};
    let _resizeContainer = null;
    let _resizeHandler = null;
    let _onLyricsChange = null;

    let songInfo = {};
    let notes = [];
    let chords = [];
    let beats = [];
    let sections = [];
    let anchors = [];
    let chordTemplates = [];
    let stringCount = 6;
    let lyrics = [];
    let toneChanges = [];
    let toneBase = "";
    let ready = false;
    let _phrases = null;
    let _mastery = 1;
    let _filteredNotes = null;
    let _filteredChords = null;
    let _filteredAnchors = null;
    let showLyrics = localStorage.getItem('showLyrics') !== 'false';
    let _drawHooks = [];
    let _renderScale = parseFloat(localStorage.getItem('renderScale') || '1');
    let _inverted = localStorage.getItem('invertHighway') === 'true';
    let _lefty = localStorage.getItem('lefty') === '1';
    let _lastChordOnFretLine = null;
    let _chordFretLineNotes = [];
    const _frameMismatchWarned = new Set();
    const _chordRenderInfo = new WeakMap();
    let _chordRenderCacheSrc = null;
    let _chordRenderCacheInverted = null;

    const VISIBLE_SECONDS = 3.0;
    const Z_CAM = 2.2;
    const Z_MAX = 10.0;
    const BG = '#080810';

    const STRING_COLORS = [
        '#cc0000', '#cca800', '#0066cc',
        '#cc6600', '#00cc66', '#9900cc',
        '#cc00aa', '#00cccc',
    ];
    const STRING_DIM = [
        '#520000', '#524200', '#002952',
        '#522900', '#005229', '#3d0052',
        '#520042', '#005252',
    ];
    const STRING_BRIGHT = [
        '#ff3c3c', '#ffe040', '#3c9cff',
        '#ff9c3c', '#3cff9c', '#cc3cff',
        '#ff3ce0', '#3ce0e0',
    ];

    function project(tOffset) {
        if (tOffset > VISIBLE_SECONDS || tOffset < -0.05) return null;
        if (tOffset < 0) return { y: 0.82 + Math.abs(tOffset) * 0.3, scale: 1.0 };

        const z = tOffset * (Z_MAX / VISIBLE_SECONDS);
        const denom = z + Z_CAM;
        if (denom < 0.01) return null;
        const scale = Z_CAM / denom;
        const y = 0.82 + (0.08 - 0.82) * (1.0 - scale);
        return { y, scale };
    }

    let displayMaxFret = 12;

    function getAnchorAt(t) {
        const src = _filteredAnchors !== null ? _filteredAnchors : anchors;
        let a = src[0] || { fret: 1, width: 4 };
        for (const anc of src) {
            if (anc.time > t) break;
            a = anc;
        }
        return a;
    }

    function getMaxFretInWindow(t) {
        const src = _filteredAnchors !== null ? _filteredAnchors : anchors;
        let maxFret = 0;
        for (const anc of src) {
            if (anc.time > t + VISIBLE_SECONDS + 2) break;
            if (anc.time + 2 < t) continue;
            const top = anc.fret + anc.width;
            if (top > maxFret) maxFret = top;
        }
        return maxFret;
    }

    function updateSmoothAnchor(anchor, dt) {
        const rate = Math.min(0.4 * dt, 0.4);
        const lookAheadMax = getMaxFretInWindow(currentTime);
        const currentMax = anchor.fret + anchor.width;
        const needed = Math.max(currentMax, lookAheadMax);
        const targetMax = Math.max(needed + 3, 8);
        displayMaxFret += (targetMax - displayMaxFret) * rate;
    }

    function fretX(fret, scale, w) {
        const hw = w * 0.52 * scale;
        const margin = hw * 0.06;
        const usable = hw * 2 - 2 * margin;
        const t = fret / Math.max(1, displayMaxFret);
        return w / 2 - hw + margin + t * usable;
    }

    function fillTextReadable(text, x, y) {
        if (!canvas || !ctx) return;
        const W = canvas.width;
        if (!_lefty) {
            ctx.fillText(text, x, y);
            return;
        }
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.fillText(text, W - x, y);
        ctx.restore();
    }

    let _renderer = null;

    function _makeBundle() {
        return {
            currentTime,
            songInfo,
            isReady: ready,

            notes: _filteredNotes !== null ? _filteredNotes : notes,
            chords: _filteredChords !== null ? _filteredChords : chords,
            anchors: _filteredAnchors !== null ? _filteredAnchors : anchors,
            beats,
            sections,
            chordTemplates,
            stringCount,
            lyrics,
            toneChanges,
            toneBase,

            mastery: _mastery,
            hasPhraseData: !!(_phrases && _phrases.length > 0),

            inverted: _inverted,
            lefty: _lefty,
            renderScale: _renderScale,
            lyricsVisible: showLyrics,

            project,
            fretX,
        };
    }

    const _defaultRenderer = {
        _ctxWarned: false,
        init(canvasEl ) {
            ctx = canvasEl.getContext('2d');
            if (!ctx && !this._ctxWarned) {
                console.error(
                    'Default 2D renderer: canvas.getContext("2d") returned null ' +
                    '— the canvas is locked to another context type. ' +
                    'Reload the page to restore the highway.'
                );
                this._ctxWarned = true;
            }
        },
        draw() {
            if (!canvas || !ready || !ctx) return;
            try {
                const W = canvas.width;
                const H = canvas.height;
                ctx.fillStyle = BG;
                ctx.fillRect(0, 0, W, H);

                const anchor = getAnchorAt(currentTime);
                updateSmoothAnchor(anchor, 1 / 60);

                ctx.save();
                if (_lefty) {
                    ctx.translate(W, 0);
                    ctx.scale(-1, 1);
                }

                drawHighway(W, H);
                drawFretLines(W, H);
                drawBeats(W, H);
                drawStrings(W, H);
                drawSustains(W, H);
                drawNowLine(W, H);
                drawNotes(W, H);
                drawChords(W, H);
                drawFretNumbers(W, H);

                for (const hook of _drawHooks) {
                    try { hook(ctx, W, H); } catch (e) {  }
                }

                ctx.restore();

                if (showLyrics) drawLyrics(W, H);
            } catch (e) {
                console.error('draw error:', e);
            }
        },
        resize() {
        },
        destroy() {
            this._ctxWarned = false;
        },
    };

    let _rendererDrawFailures = 0;
    const MAX_RENDERER_DRAW_FAILURES = 3;

    let _rendererInited = false;

    function _destroyCurrentIfInited() {
        if (_renderer && _rendererInited && typeof _renderer.destroy === 'function') {
            try { _renderer.destroy(); }
            catch (e) { console.error('renderer destroy:', e); }
        }
        _rendererInited = false;
    }

    function _emitVizReverted(reason) {
        if (window.slopsmith && typeof window.slopsmith.emit === 'function') {
            try { window.slopsmith.emit('viz:reverted', { reason }); }
            catch (e) { console.error('viz:reverted emit:', e); }
        }
    }

    function _setRenderer(r) {
        _destroyCurrentIfInited();
        let next;
        if (r == null) {
            next = _defaultRenderer;
        } else if (typeof r.draw === 'function') {
            next = r;
        } else {
            console.error('setRenderer: renderer missing draw(bundle) function; reverting to default.');
            next = _defaultRenderer;
        }
        _renderer = next;
        _rendererDrawFailures = 0;
        if (!canvas) return;
        const bundle = _makeBundle();
        let initSucceeded = typeof _renderer.init !== 'function';
        if (typeof _renderer.init === 'function') {
            try {
                _renderer.init(canvas, bundle);
                initSucceeded = true;
            }
            catch (e) {
                console.error('renderer init:', e);
                if (_renderer !== _defaultRenderer) {
                    if (typeof _renderer.destroy === 'function') {
                        try { _renderer.destroy(); }
                        catch (destroyErr) {
                            console.error('renderer destroy after init failure:', destroyErr);
                        }
                    }
                    _renderer = _defaultRenderer;
                    _emitVizReverted('init-failure');
                    if (typeof _renderer.init === 'function') {
                        try {
                            _renderer.init(canvas, _makeBundle());
                            initSucceeded = true;
                        }
                        catch (e2) {
                            console.error('default renderer init after revert:', e2);
                        }
                    } else {
                        initSucceeded = true;
                    }
                }
            }
        }
        _rendererInited = initSucceeded;
        if (!_rendererInited) return;
        if (typeof _renderer.resize === 'function') {
            try { _renderer.resize(canvas.width, canvas.height); }
            catch (e) { console.error('renderer resize:', e); }
        }
    }

    function draw() {
        animFrame = requestAnimationFrame(draw);
        if (!canvas || !_renderer) return;
        if (!ready) return;
        const bundle = _renderer === _defaultRenderer ? undefined : _makeBundle();
        try {
            _renderer.draw(bundle);
            _rendererDrawFailures = 0;
        } catch (e) {
            _rendererDrawFailures += 1;
            console.error('renderer draw:', e);
            if (_rendererDrawFailures >= MAX_RENDERER_DRAW_FAILURES &&
                _renderer !== _defaultRenderer) {
                console.error(
                    'renderer draw: failed ' + _rendererDrawFailures +
                    ' frames in a row; reverting to default renderer.'
                );
                _setRenderer(_defaultRenderer);
                _emitVizReverted('draw-failure');
            }
        }
    }

    function drawHighway(W, H) {
        const strips = 40;
        for (let i = 0; i < strips; i++) {
            const t0 = (i / strips) * VISIBLE_SECONDS;
            const t1 = ((i + 1) / strips) * VISIBLE_SECONDS;
            const p0 = project(t0), p1 = project(t1);
            if (!p0 || !p1) continue;

            const hw0 = W * 0.26 * p0.scale;
            const hw1 = W * 0.26 * p1.scale;
            const bright = 18 + 10 * p0.scale;

            ctx.fillStyle = `rgb(${bright|0},${bright|0},${(bright+14)|0})`;
            ctx.beginPath();
            ctx.moveTo(W/2 - hw0, p0.y * H);
            ctx.lineTo(W/2 + hw0, p0.y * H);
            ctx.lineTo(W/2 + hw1, p1.y * H);
            ctx.lineTo(W/2 - hw1, p1.y * H);
            ctx.fill();
        }
    }

    function drawFretLines(W, H) {
        const lo = 0;
        const hi = Math.ceil(displayMaxFret);
        const strTop = H * 0.83;
        const strBot = H * 0.95;
        const fretWireX = (fret, scale) => {
            if (fret <= 0) {
                const first = fretX(0, scale, W);
                const second = fretX(1, scale, W);
                return first - (second - first) / 2;
            }
            return (fretX(fret - 1, scale, W) + fretX(fret, scale, W)) / 2;
        };

        for (let fret = lo; fret <= hi; fret++) {
            if (fret < 0) continue;
            ctx.beginPath();
            let drew = false;
            for (let i = 0; i <= 40; i++) {
                const t = (i / 40) * VISIBLE_SECONDS;
                const p = project(t);
                if (!p) continue;
                const x = fretWireX(fret, p.scale);
                if (!drew) ctx.moveTo(x, p.y * H);
                else ctx.lineTo(x, p.y * H);
                drew = true;
            }
            if (!drew) continue;

            ctx.lineCap = 'round';
            ctx.strokeStyle = 'rgba(2, 4, 14, 0.72)';
            ctx.lineWidth = fret === 0 ? 2 : 3;
            ctx.stroke();
            ctx.strokeStyle = fret === 0 ? 'rgba(210, 220, 235, 0.13)' : 'rgba(210, 220, 235, 0.30)';
            ctx.lineWidth = fret === 0 ? 0.8 : 1.4;
            ctx.stroke();

            if (fret > 0) {
                const x = fretWireX(fret, 1);
                ctx.strokeStyle = 'rgba(2, 4, 14, 0.82)';
                ctx.lineWidth = 5;
                ctx.beginPath();
                ctx.moveTo(x, strTop);
                ctx.lineTo(x, strBot);
                ctx.stroke();

                ctx.strokeStyle = 'rgba(225, 232, 242, 0.62)';
                ctx.lineWidth = 2;
                ctx.beginPath();
                ctx.moveTo(x, strTop);
                ctx.lineTo(x, strBot);
                ctx.stroke();
            }
            ctx.lineCap = 'butt';
        }
    }

    function drawBeats(W, H) {
        for (const beat of beats) {
            const tOff = beat.time - currentTime;
            const p = project(tOff);
            if (!p || p.scale < 0.06) continue;
            const hw = W * 0.26 * p.scale;
            const isMeasure = beat.measure >= 0;
            ctx.strokeStyle = isMeasure ? '#343450' : '#202038';
            ctx.lineWidth = isMeasure ? 2 : 1;
            ctx.beginPath();
            ctx.moveTo(W/2 - hw, p.y * H);
            ctx.lineTo(W/2 + hw, p.y * H);
            ctx.stroke();
        }
    }

    function drawStrings(W, H) {
        const strTop = H * 0.83;
        const strBot = H * 0.95;
        const margin = W * 0.03;
        const span = Math.max(1, stringCount - 1);
        for (let i = 0; i < stringCount; i++) {
            const yi = _inverted ? (stringCount - 1 - i) : i;
            const y = strTop + (yi / span) * (strBot - strTop);
            ctx.strokeStyle = STRING_COLORS[i] || '#888';
            ctx.lineWidth = 3;
            ctx.beginPath();
            ctx.moveTo(margin, y);
            ctx.lineTo(W - margin, y);
            ctx.stroke();
        }
    }

    function drawNowLine(W, H) {
        const y = H * 0.82;
        const hw = W * 0.26;
        for (let i = 1; i < 5; i++) {
            const a = Math.max(0, 70 - i * 15);
            ctx.strokeStyle = `rgba(${a},${a},${a+8},1)`;
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(W/2 - hw, y - i);
            ctx.lineTo(W/2 + hw, y - i);
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(W/2 - hw, y + i);
            ctx.lineTo(W/2 + hw, y + i);
            ctx.stroke();
        }
        ctx.strokeStyle = '#dce0f0';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(W/2 - hw, y);
        ctx.lineTo(W/2 + hw, y);
        ctx.stroke();
    }

    function drawLegatoMarker(x, y, width, height, hammerOn, pullOff) {
        if (!hammerOn && !pullOff) return;
        const markerW = Math.max(12, Math.min(width * 0.92, height * 1.18));
        const markerH = Math.max(10, height * 0.86);
        const pad = Math.max(1.6, height * 0.045);
        const drawTriangle = (direction, inset) => {
            const w = markerW + inset * 2;
            const h = markerH + inset * 2;
            ctx.beginPath();
            if (direction === "up") {
                ctx.moveTo(x - w / 2, y + h * 0.38);
                ctx.lineTo(x, y - h * 0.46);
                ctx.lineTo(x + w / 2, y + h * 0.38);
            } else {
                ctx.moveTo(x - w / 2, y - h * 0.38);
                ctx.lineTo(x, y + h * 0.46);
                ctx.lineTo(x + w / 2, y - h * 0.38);
            }
            ctx.closePath();
        };

        ctx.save();
        ctx.shadowColor = 'rgba(0,0,0,0.85)';
        ctx.shadowBlur = Math.max(3, height * 0.08);
        ctx.shadowOffsetY = Math.max(1, height * 0.025);
        ctx.fillStyle = 'rgba(0,0,0,0.72)';
        if (hammerOn) { drawTriangle("up", pad); ctx.fill(); }
        if (pullOff) { drawTriangle("down", pad); ctx.fill(); }

        ctx.shadowColor = 'transparent';
        ctx.fillStyle = '#fff';
        ctx.strokeStyle = 'rgba(0,0,0,0.68)';
        ctx.lineJoin = 'round';
        ctx.lineWidth = Math.max(1.8, height * 0.055);
        if (hammerOn) { drawTriangle("up", 0); ctx.fill(); ctx.stroke(); }
        if (pullOff) { drawTriangle("down", 0); ctx.fill(); ctx.stroke(); }
        ctx.restore();
    }

    function drawMaterialBody(x, y, size, color, dark, bright, path) {
        const rim = Math.max(2, size * 0.065);
        const glow = Math.max(5, size * 0.16);
        const hi = bright || '#f6fbff';
        const shade = dark || '#111827';
        const gradient = ctx.createLinearGradient(x, y - size * 0.58, x, y + size * 0.58);
        gradient.addColorStop(0, hi);
        gradient.addColorStop(0.18, color);
        gradient.addColorStop(0.68, color);
        gradient.addColorStop(1, shade);

        ctx.save();
        ctx.shadowColor = color;
        ctx.shadowBlur = glow;
        ctx.fillStyle = shade;
        path(rim * 1.7);
        ctx.fill();

        ctx.shadowColor = 'transparent';
        ctx.fillStyle = gradient;
        path(0);
        ctx.fill();

        ctx.save();
        path(0);
        ctx.clip();
        ctx.fillStyle = 'rgba(255,255,255,0.22)';
        ctx.fillRect(x - size, y - size * 0.55, size * 2, size * 0.28);
        ctx.fillStyle = 'rgba(0,0,0,0.18)';
        ctx.fillRect(x - size, y + size * 0.20, size * 2, size * 0.42);
        ctx.restore();

        ctx.strokeStyle = hi;
        ctx.lineWidth = rim;
        path(0);
        ctx.stroke();
        ctx.restore();
    }

    function drawPuckBody(x, y, size, color, dark, bright, accent = false) {
        const w = size * (accent ? 1.16 : 1);
        const h = size * (accent ? 0.98 : 1);
        const r = size * 0.18;
        const path = (pad) => {
            if (!accent) {
                roundRect(ctx, x - w / 2 - pad, y - h / 2 - pad, w + pad * 2, h + pad * 2, Math.max(1, r + pad));
                return;
            }

            const left = x - w / 2 - pad;
            const right = x + w / 2 + pad;
            const top = y - h / 2 - pad;
            const bottom = y + h / 2 + pad;
            const cut = Math.max(3, h * 0.18 + pad);
            ctx.beginPath();
            ctx.moveTo(left + cut, top);
            ctx.lineTo(right - cut, top);
            ctx.lineTo(right, top + cut);
            ctx.lineTo(right, bottom - cut);
            ctx.lineTo(right - cut, bottom);
            ctx.lineTo(left + cut, bottom);
            ctx.lineTo(left, bottom - cut);
            ctx.lineTo(left, top + cut);
            ctx.closePath();
        };

        drawMaterialBody(x, y, size, color, dark, bright, path);

        if (accent) {
            ctx.save();
            ctx.strokeStyle = 'rgba(255,255,255,0.86)';
            ctx.lineWidth = Math.max(1.5, size * 0.045);
            path(-Math.max(3, size * 0.12));
            ctx.stroke();
            ctx.restore();
        }
    }

    function drawAccentRim(x, y, width, height) {
        const size = Math.max(width, height) * 1.08;
        const cut = size * 0.17;

        ctx.save();
        ctx.shadowColor = 'rgba(255,255,255,0.62)';
        ctx.shadowBlur = Math.max(5, size * 0.12);
        ctx.strokeStyle = 'rgba(255,255,255,0.92)';
        ctx.lineWidth = Math.max(2, size * 0.055);
        ctx.beginPath();
        ctx.moveTo(x - size * 0.50 + cut, y - size * 0.45);
        ctx.lineTo(x + size * 0.50 - cut, y - size * 0.45);
        ctx.lineTo(x + size * 0.50, y - size * 0.45 + cut);
        ctx.lineTo(x + size * 0.50, y + size * 0.45 - cut);
        ctx.lineTo(x + size * 0.50 - cut, y + size * 0.45);
        ctx.lineTo(x - size * 0.50 + cut, y + size * 0.45);
        ctx.lineTo(x - size * 0.50, y + size * 0.45 - cut);
        ctx.lineTo(x - size * 0.50, y - size * 0.45 + cut);
        ctx.closePath();
        ctx.stroke();
        ctx.restore();
    }

    function drawLegatoNoteBody(x, y, size, color, dark, bright, hammerOn, pullOff) {
        const frameW = size * 1.18;
        const frameH = size * 0.72;
        const border = Math.max(3, size * 0.10);
        const radius = Math.max(3, size * 0.12);
        const wedgeW = frameW * 0.94;
        const wedgeTipY = size * 0.78;
        const direction = hammerOn ? "up" : "down";

        const frame = (pad) => {
            roundRect(
                ctx,
                x - frameW / 2 - pad,
                y - frameH / 2 - pad,
                frameW + pad * 2,
                frameH + pad * 2,
                radius + pad
            );
        };
        const wedge = (pad) => {
            const w = wedgeW + pad * 2;
            ctx.beginPath();
            if (direction === "up") {
                ctx.moveTo(x - w / 2, y + frameH * 0.34 + pad);
                ctx.lineTo(x + w / 2, y + frameH * 0.34 + pad);
                ctx.lineTo(x, y - wedgeTipY - pad);
            } else {
                ctx.moveTo(x - w / 2, y - frameH * 0.34 - pad);
                ctx.lineTo(x + w / 2, y - frameH * 0.34 - pad);
                ctx.lineTo(x, y + wedgeTipY + pad);
            }
            ctx.closePath();
        };

        ctx.save();
        ctx.shadowColor = color;
        ctx.shadowBlur = Math.max(8, size * 0.20);
        ctx.fillStyle = dark;
        frame(border * 0.65);
        ctx.fill();

        ctx.shadowColor = 'transparent';
        ctx.fillStyle = color;
        frame(0);
        ctx.fill();

        ctx.fillStyle = 'rgba(3, 6, 18, 0.96)';
        roundRect(
            ctx,
            x - frameW / 2 + border,
            y - frameH / 2 + border,
            frameW - border * 2,
            frameH - border * 2,
            Math.max(1, radius - border * 0.65)
        );
        ctx.fill();

        ctx.strokeStyle = bright;
        ctx.lineWidth = Math.max(1.4, size * 0.035);
        frame(0);
        ctx.stroke();

        ctx.shadowColor = 'rgba(255,255,255,0.75)';
        ctx.shadowBlur = Math.max(5, size * 0.13);
        ctx.fillStyle = '#f6fbff';
        wedge(0);
        ctx.fill();

        ctx.shadowColor = 'transparent';
        ctx.strokeStyle = 'rgba(0,0,0,0.78)';
        ctx.lineJoin = 'round';
        ctx.lineWidth = Math.max(2, size * 0.055);
        wedge(0);
        ctx.stroke();
        ctx.restore();
    }

    function radialPath(cx, cy, outer, inner, points, rotation = -Math.PI / 2) {
        ctx.beginPath();
        for (let i = 0; i < points * 2; i++) {
            const r = i % 2 === 0 ? outer : inner;
            const a = rotation + i * Math.PI / points;
            const x = cx + Math.cos(a) * r;
            const y = cy + Math.sin(a) * r;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
        }
        ctx.closePath();
    }

    function drawRadialBody(x, y, size, color, dark, bright, points, innerRatio) {
        const outer = size * 0.58;
        drawMaterialBody(x, y, size, color, dark, bright, (pad) => {
            radialPath(x, y, outer + pad, outer * innerRatio + pad, points);
        });
    }

    function scallopedPath(x, y, radius, lobes, wobble) {
        ctx.beginPath();
        const steps = lobes * 8;
        for (let i = 0; i <= steps; i++) {
            const a = -Math.PI / 2 + (i / steps) * Math.PI * 2;
            const r = radius * (1 + Math.cos(a * lobes) * wobble);
            const px = x + Math.cos(a) * r;
            const py = y + Math.sin(a) * r;
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
        }
        ctx.closePath();
    }

    function drawScallopedBody(x, y, size, color, dark, lobes = 8) {
        const radius = size * 0.50;
        const wobble = 0.075;
        drawMaterialBody(x, y, size, color, dark, '#f6fbff', (pad) => {
            scallopedPath(x, y, radius + pad, lobes, wobble);
        });
    }

    function drawTapBody(x, y, size, color, dark) {
        const w = size * 0.95;
        const h = size * 1.02;
        const draw = (pad) => {
            ctx.beginPath();
            ctx.moveTo(x, y - h / 2 - pad);
            ctx.lineTo(x + w / 2 + pad, y - h * 0.05);
            ctx.lineTo(x + w * 0.34 + pad, y + h / 2 + pad);
            ctx.lineTo(x - w * 0.34 - pad, y + h / 2 + pad);
            ctx.lineTo(x - w / 2 - pad, y - h * 0.05);
            ctx.closePath();
        };
        drawMaterialBody(x, y, size, color, dark, '#f6fbff', draw);
    }

    function drawMuteMarker(x, y, width, height) {
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = Math.max(2, height * 0.09);
        ctx.beginPath();
        ctx.moveTo(x - width * 0.24, y - height * 0.24);
        ctx.lineTo(x + width * 0.24, y + height * 0.24);
        ctx.moveTo(x + width * 0.24, y - height * 0.24);
        ctx.lineTo(x - width * 0.24, y + height * 0.24);
        ctx.stroke();
    }

    function drawLineArrow(x0, y0, x1, y1, color, width) {
        const dx = x1 - x0;
        const dy = y1 - y0;
        const len = Math.hypot(dx, dy);
        if (len < 4) return;
        const ux = dx / len, uy = dy / len;
        const ah = Math.max(7, width * 2.8);
        const aw = ah * 0.55;
        const bx = x1 - ux * ah, by = y1 - uy * ah;
        const px = -uy, py = ux;

        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(bx + px * aw, by + py * aw);
        ctx.moveTo(x1, y1);
        ctx.lineTo(bx - px * aw, by - py * aw);
        ctx.stroke();
    }

    function drawTremoloTail(x0, y0, x1, y1, amp, step) {
        const dx = x1 - x0;
        const dy = y1 - y0;
        const len = Math.hypot(dx, dy);
        if (len < step) return;
        const ux = dx / len, uy = dy / len;
        const px = -uy, py = ux;
        ctx.strokeStyle = '#ff0';
        ctx.lineWidth = Math.max(1.5, amp * 0.35);
        ctx.beginPath();
        for (let d = 0, i = 0; d <= len; d += step, i++) {
            const wobble = (i % 2 === 0 ? -1 : 1) * amp;
            const x = x0 + ux * d + px * wobble;
            const y = y0 + uy * d + py * wobble;
            if (d === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
        }
        ctx.stroke();
    }

    function drawNote(W, H, x, y, scale, string, fret, opts) {
        const isHarmonic = opts?.hm || opts?.hp || false;
        const isPinchHarmonic = opts?.hp || false;
        const isChord = opts?.chord || false;
        const bend = opts?.bn || 0;
        const slide = opts?.sl || -1;
        const unpitchedSlide = opts?.slu || -1;
        const hammerOn = opts?.ho || false;
        const pullOff = opts?.po || false;
        const tap = opts?.tp || false;
        const palmMute = opts?.pm || false;
        const deadMute = opts?.mt || false;
        const tremolo = opts?.tr || false;
        const accent = opts?.ac || false;
        const szBase = Math.max(12, 80 * scale * (H / 900));
        const legato = hammerOn || pullOff;
        const sz = palmMute ? Math.max(8, szBase * 0.62) : szBase;
        const half = sz / 2;
        const color = STRING_COLORS[string] || '#888';
        const dark = STRING_DIM[string] || '#222';
        const bright = STRING_BRIGHT[string] || '#fff';

        if (sz < 6) {
            ctx.fillStyle = color;
            ctx.beginPath();
            ctx.arc(x, y, 2, 0, Math.PI * 2);
            ctx.fill();
            return;
        }

        if (fret === 0 && !isChord) {
            if (legato && !palmMute && !deadMute && !tap) {
                drawLegatoNoteBody(W/2, y, sz, color, dark, bright, hammerOn, pullOff);
                if (accent) drawAccentRim(W/2, y, sz, sz);

                const fontSize = Math.max(10, sz * 0.5) | 0;
                ctx.fillStyle = '#111827';
                ctx.font = `bold ${fontSize}px sans-serif`;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                const labelY = y + (pullOff ? sz * 0.10 : -sz * 0.10);
                fillTextReadable('0', W/2, labelY);
                return;
            }

            if (palmMute || deadMute || tap) {
                if (deadMute) drawScallopedBody(W/2, y, sz, color, dark);
                else if (tap) drawTapBody(W/2, y, sz, color, dark);
                else drawScallopedBody(W/2, y, sz, color, dark, 9);

                drawLegatoMarker(W/2, y, sz, sz, hammerOn, pullOff);
                if (accent) drawAccentRim(W/2, y, sz, sz);
                if (deadMute) drawMuteMarker(W/2, y, sz, sz);

                const fontSize = Math.max(8, sz * 0.5) | 0;
                ctx.fillStyle = '#fff';
                ctx.font = `bold ${fontSize}px sans-serif`;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                if (!deadMute) fillTextReadable('0', W/2, y);
                return;
            }

            const hw = palmMute ? Math.max(10, sz * 0.82) : W * 0.26 * scale;
            const barH = Math.max(5, sz * (palmMute ? 0.34 : 0.45));
            ctx.fillStyle = dark;
            roundRect(ctx, W/2 - hw - 1, y - barH/2 - 1, hw * 2 + 2, barH + 2, 3);
            ctx.fill();
            ctx.fillStyle = color;
            roundRect(ctx, W/2 - hw, y - barH/2, hw * 2, barH, 2);
            ctx.fill();
            drawLegatoMarker(W/2, y, hw * 2, barH, hammerOn, pullOff);
            if (accent) drawAccentRim(W/2, y, Math.min(hw * 2, sz * 1.5), sz);
            if (deadMute) drawMuteMarker(W/2, y, hw * 2, barH);
            const fontSize = Math.max(8, sz * 0.5) | 0;
            ctx.fillStyle = '#fff';
            ctx.font = `bold ${fontSize}px sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            if (!deadMute) fillTextReadable('0', W/2, y);

            if (sz >= 14) {
                if (tremolo) {
                    const ty = y - barH/2 - 6;
                    ctx.strokeStyle = '#ff0';
                    ctx.lineWidth = 1.5;
                    ctx.beginPath();
                    for (let i = -3; i <= 3; i++) {
                        const wx = W/2 + i * sz * 0.08;
                        const wy = ty + Math.sin(i * 2) * 3;
                        if (i === -3) ctx.moveTo(wx, wy);
                        else ctx.lineTo(wx, wy);
                    }
                    ctx.stroke();
                }
            }
            return;
        }

        if (isPinchHarmonic) {
            drawRadialBody(x, y, sz, color, dark, bright, 5, 0.58);
            drawLegatoMarker(x, y, sz, sz, hammerOn, pullOff);
        } else if (isHarmonic) {
            const dh = half * 1.15;
            ctx.fillStyle = dark;
            ctx.beginPath();
            ctx.moveTo(x, y - dh - 3); ctx.lineTo(x + half + 3, y);
            ctx.lineTo(x, y + dh + 3); ctx.lineTo(x - half - 3, y);
            ctx.closePath(); ctx.fill();
            ctx.fillStyle = color;
            ctx.beginPath();
            ctx.moveTo(x, y - dh); ctx.lineTo(x + half, y);
            ctx.lineTo(x, y + dh); ctx.lineTo(x - half, y);
            ctx.closePath(); ctx.fill();
            ctx.strokeStyle = STRING_BRIGHT[string] || '#fff';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(x, y - dh); ctx.lineTo(x + half, y);
            ctx.lineTo(x, y + dh); ctx.lineTo(x - half, y);
            ctx.closePath(); ctx.stroke();
            drawLegatoMarker(x, y, sz, sz, hammerOn, pullOff);
        } else {
            if (deadMute) {
                drawScallopedBody(x, y, sz, color, dark);
            } else if (tap) {
                drawTapBody(x, y, sz, color, dark);
            } else if (palmMute) {
                drawScallopedBody(x, y, sz, color, dark, 9);
            } else if (legato) {
                drawLegatoNoteBody(x, y, sz, color, dark, bright, hammerOn, pullOff);
            } else {
                drawPuckBody(x, y, sz, color, dark, bright, accent);
            }
            if (deadMute || tap || palmMute) {
                drawLegatoMarker(x, y, sz, sz, hammerOn, pullOff);
            }
        }
        if (accent && (isPinchHarmonic || isHarmonic || deadMute || tap || palmMute || legato)) {
            drawAccentRim(x, y, sz, sz);
        }
        if (deadMute) drawMuteMarker(x, y, sz, sz);

        const fontSize = Math.max(10, sz * 0.5) | 0;
        ctx.fillStyle = legato && !deadMute ? '#111827' : '#fff';
        ctx.font = `bold ${fontSize}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const labelY = legato && !deadMute
            ? y + (pullOff ? sz * 0.10 : -sz * 0.10)
            : y;
        if (!deadMute) fillTextReadable(String(fret), x, labelY);

        if (bend && bend > 0 && sz >= 12) {
            const lw = Math.max(2, sz / 10);
            const arrowH = sz * 0.55 * Math.min(bend, 2);
            const ay = y - half - 4;
            const tipY = ay - arrowH;

            ctx.strokeStyle = '#fff';
            ctx.lineWidth = lw;

            ctx.beginPath();
            ctx.moveTo(x, ay);
            ctx.quadraticCurveTo(x + sz * 0.2, ay - arrowH * 0.5, x, tipY);
            ctx.stroke();

            ctx.beginPath();
            ctx.moveTo(x - sz * 0.12, tipY + sz * 0.12);
            ctx.lineTo(x, tipY);
            ctx.lineTo(x + sz * 0.12, tipY + sz * 0.12);
            ctx.stroke();

            let label;
            if (bend === 0.5) label = '½';
            else if (bend === 1) label = 'full';
            else if (bend === 1.5) label = '1½';
            else if (bend === 2) label = '2';
            else label = bend.toFixed(1);

            ctx.fillStyle = '#fff';
            ctx.font = `bold ${Math.max(9, sz * 0.28) | 0}px sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'bottom';
            fillTextReadable(label, x, tipY - 2);
        }

        if (sz < 14) return;

        if (slide >= 0 || unpitchedSlide >= 0) {
            const target = slide >= 0 ? slide : unpitchedSlide;
            const dir = target > fret ? -1 : 1;
            const color = unpitchedSlide >= 0 && slide < 0 ? '#b8bcc6' : '#fff';
            drawLineArrow(x - sz * 0.3, y + dir * sz * 0.3, x + sz * 0.3, y - dir * sz * 0.3, color, Math.max(2, sz / 10));
        }

        if (tremolo) {
            const ty = y - half - (bend > 0 ? sz * 0.7 : 6);
            ctx.strokeStyle = '#ff0';
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            for (let i = -3; i <= 3; i++) {
                const wx = x + i * sz * 0.08;
                const wy = ty + Math.sin(i * 2) * 3;
                if (i === -3) ctx.moveTo(wx, wy);
                else ctx.lineTo(wx, wy);
            }
            ctx.stroke();
        }

    }

    function drawSustains(W, H) {
        const src = _filteredNotes !== null ? _filteredNotes : notes;
        for (const n of src) {
            if (n.sus <= 0.01) continue;
            const end = n.t + n.sus;
            if (end < currentTime || n.t > currentTime + VISIBLE_SECONDS) continue;

            const t0 = Math.max(n.t - currentTime, 0);
            const t1 = Math.min(end - currentTime, VISIBLE_SECONDS);
            if (t0 >= t1) continue;

            const p0 = project(t0), p1 = project(t1);
            if (!p0 || !p1) continue;

            const slide = typeof n.sl === 'number' && n.sl >= 0;
            const unpitchedSlide = typeof n.slu === 'number' && n.slu >= 0;
            const targetFret = slide ? n.sl : (unpitchedSlide ? n.slu : n.f);
            const x0 = fretX(n.f, p0.scale, W);
            const x1 = fretX(targetFret, p1.scale, W);
            const sw0 = Math.max(2, 6 * p0.scale);
            const sw1 = Math.max(2, 6 * p1.scale);
            const y0 = p0.y * H;
            const y1 = p1.y * H;

            ctx.fillStyle = unpitchedSlide ? 'rgba(150,155,165,0.55)' : (STRING_DIM[n.s] || '#333');
            ctx.beginPath();
            ctx.moveTo(x0 - sw0, y0);
            ctx.lineTo(x0 + sw0, y0);
            ctx.lineTo(x1 + sw1, y1);
            ctx.lineTo(x1 - sw1, y1);
            ctx.fill();

            if (slide || unpitchedSlide) {
                drawLineArrow(x0, y0, x1, y1, unpitchedSlide ? '#b8bcc6' : '#fff', Math.max(2, 3 * p0.scale));
            }
            if (n.bn && n.bn > 0) {
                const midX = (x0 + x1) / 2;
                const midY = (y0 + y1) / 2 - Math.max(8, 18 * p0.scale);
                ctx.strokeStyle = '#fff';
                ctx.lineWidth = Math.max(2, 3 * p0.scale);
                ctx.beginPath();
                ctx.moveTo(x0, y0);
                ctx.quadraticCurveTo(midX, midY, x1, y1);
                ctx.stroke();

                ctx.fillStyle = '#fff';
                ctx.font = `bold ${Math.max(9, 14 * p0.scale) | 0}px sans-serif`;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'bottom';
                fillTextReadable(n.bn.toFixed(1), midX, midY - 2);
            }
            if (n.tr) drawTremoloTail(x0, y0, x1, y1, Math.max(2, 4 * p0.scale), Math.max(6, 10 * p0.scale));
        }
    }

    function drawNotes(W, H) {
        const src = _filteredNotes !== null ? _filteredNotes : notes;
        const tMin = currentTime - 0.25;
        const tMax = currentTime + VISIBLE_SECONDS;
        let lo = bsearch(src, tMin);
        let hi = bsearch(src, tMax);

        while (lo > 0 && src[lo-1].t + src[lo-1].sus > currentTime) lo--;

        const drawnNotes = [];

        for (let i = hi - 1; i >= lo; i--) {
            const n = src[i];
            let tOff = n.t - currentTime;

            let p;
            if (tOff < -0.05 && n.sus > 0 && n.t + n.sus > currentTime) {
                p = { y: 0.82, scale: 1.0 };
            } else {
                p = project(tOff);
            }
            if (!p) continue;

            const x = fretX(n.f, p.scale, W);
            drawNote(W, H, x, p.y * H, p.scale, n.s, n.f, n);
            drawnNotes.push({ t: n.t, s: n.s, f: n.f, bn: n.bn || 0, x, y: p.y * H, scale: p.scale });
        }

        drawUnisonBends(W, H, drawnNotes);
    }

    function drawUnisonBends(W, H, drawnNotes) {
        const groups = [];
        const used = new Set();
        for (let i = 0; i < drawnNotes.length; i++) {
            if (used.has(i)) continue;
            const group = [drawnNotes[i]];
            used.add(i);
            for (let j = i + 1; j < drawnNotes.length; j++) {
                if (used.has(j)) continue;
                if (Math.abs(drawnNotes[j].t - drawnNotes[i].t) < 0.01) {
                    group.push(drawnNotes[j]);
                    used.add(j);
                }
            }
            if (group.length >= 2) groups.push(group);
        }

        for (const group of groups) {
            const bent = group.filter(n => n.bn > 0);
            const unbent = group.filter(n => n.bn === 0);
            if (bent.length === 0 || unbent.length === 0) continue;

            for (const bn of bent) {
                let closest = unbent[0];
                for (const ub of unbent) {
                    if (Math.abs(ub.s - bn.s) < Math.abs(closest.s - bn.s)) closest = ub;
                }

                const sz = Math.max(12, 80 * bn.scale * (H / 900));
                if (sz < 14) continue;

                const x1 = bn.x, y1 = bn.y;
                const x2 = closest.x, y2 = closest.y;
                const midX = (x1 + x2) / 2 + sz * 0.5;
                const midY = (y1 + y2) / 2;

                ctx.save();
                ctx.strokeStyle = '#60d0ff';
                ctx.lineWidth = Math.max(2, sz / 12);
                ctx.setLineDash([4, 4]);
                ctx.beginPath();
                ctx.moveTo(x1, y1);
                ctx.quadraticCurveTo(midX, midY, x2, y2);
                ctx.stroke();
                ctx.setLineDash([]);
                ctx.restore();

                const labelSz = Math.max(10, sz * 0.3) | 0;
                ctx.fillStyle = '#60d0ff';
                ctx.font = `bold ${labelSz}px sans-serif`;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                const cpX = (x1 + 2 * midX + x2) / 4;
                const cpY = (y1 + 2 * midY + y2) / 4;
                fillTextReadable('U', cpX + sz * 0.3, cpY);
            }
        }
    }

    function drawChords(W, H) {
        const src = _filteredChords !== null ? _filteredChords : chords;
        _ensureChordRenderCache(src);

        const tMin = currentTime - 0.25;
        const tMax = currentTime + VISIBLE_SECONDS;
        const lo = bsearchChords(src, tMin);
        const hi = bsearchChords(src, tMax);

        _updateFretLinePreview(src, lo, hi);
        _drawFretLineChordPreview(W, H);

        for (let i = hi - 1; i >= lo; i--) {
            const ch = src[i];
            const p = project(ch.t - currentTime);
            if (!p) continue;

            const info = _chordRenderInfo.get(ch);
            const { isFull, baseFret } = info;

            const sorted = [...ch.notes].sort((a, b) => _inverted ? b.s - a.s : a.s - b.s);
            const sz = Math.max(10, 28 * p.scale * (H / 900));
            const spread = sz * 0.85;
            const minSpread = sz + 16 * p.scale;
            const actualSpread = Math.max(spread, minSpread);
            const actualTotalH = actualSpread * Math.max(0, sorted.length - 1);

            const { tmpl, getTemplateFret, isOpen } = getChordTemplateInfo(ch.id, chordTemplates);
            const nonZeroNotes = sorted.filter(cn => !isOpen(cn));
            const hasNonZero = nonZeroNotes.length >= 1;

            const frameLeftFret = baseFret;
            const frameRightFret = baseFret + CHORD_FRAME_FRETS;

            if (hasNonZero && !_frameMismatchWarned.has(ch.id)) {
                const notesInFrame = nonZeroNotes.every(cn => cn.f >= frameLeftFret && cn.f <= frameRightFret);
                if (!notesInFrame) {
                    _frameMismatchWarned.add(ch.id);
                    console.warn('Chord frame mismatch:', ch.id, { frameLeftFret, frameRightFret, nonZeroFrets: nonZeroNotes.map(cn => cn.f) });
                }
            }

            const xMin = hasNonZero ? Math.min(...nonZeroNotes.map(cn => fretX(cn.f, p.scale, W))) : null;
            const xMax = hasNonZero ? Math.max(...nonZeroNotes.map(cn => fretX(cn.f, p.scale, W))) : null;

            const allMuted = sorted.length > 0 && sorted.every(cn => cn.mt);
            if (allMuted) {
                const { boxX, boxW, boxTop, boxH } = _computeChordBox(p, H, W, sorted, sz, actualSpread, baseFret);

                ctx.strokeStyle = MUTE_BOX_STROKE;
                ctx.lineWidth = Math.max(2, sz / 6);
                roundRect(ctx, boxX, boxTop, boxW, boxH, 2);
                ctx.stroke();

                ctx.fillStyle = MUTE_BOX_BAR;
                ctx.fillRect(boxX, boxTop + 2, boxW, 4);

                const xInset = sz * 0.6;
                const xStartX = boxX + xInset;
                const xEndX = boxX + boxW - xInset;
                ctx.beginPath();
                ctx.moveTo(xStartX, boxTop + sz * 0.5);
                ctx.lineTo(xEndX, boxTop + boxH - sz * 0.5);
                ctx.moveTo(xEndX, boxTop + sz * 0.5);
                ctx.lineTo(xStartX, boxTop + boxH - sz * 0.5);
                ctx.stroke();

                continue;
            }

            if (!isFull) {
                const { boxX, boxW, boxTop, boxH } = _computeChordBox(p, H, W, sorted, sz, actualSpread, baseFret);

                ctx.fillStyle = REPEAT_BOX_FILL;
                roundRect(ctx, boxX, boxTop, boxW, boxH, 2);
                ctx.fill();

                ctx.fillStyle = REPEAT_BOX_BAR;
                ctx.fillRect(boxX, boxTop + 2, boxW, 4);

                continue;
            }

            if (hasNonZero || sorted.length >= 2) {
                const positions = (hasNonZero ? nonZeroNotes : sorted).map((cn, j) => ({
                    x: fretX(cn.f, p.scale, W),
                    y: p.y * H - actualTotalH / 2 + j * actualSpread,
                }));
                const barY = positions[0].y - sz * 0.7;
                const barLeft = hasNonZero ? xMin : fretX(frameLeftFret, p.scale, W);
                const barRight = hasNonZero ? xMax : fretX(frameRightFret, p.scale, W);

                ctx.fillStyle = REPEAT_BOX_BAR;
                ctx.lineWidth = Math.max(3, sz / 4);
                roundRect(ctx, barLeft - 2, barY - 2, barRight - barLeft + 4, 4, 2);
                ctx.fill();
                for (const pos of positions) {
                    ctx.fillRect(pos.x - 2, barY, 4, pos.y - sz / 2 - barY);
                }
            }

            if (!ch.hd && p.scale > 0.15 && tmpl && tmpl.name) {
                const labelY = hasNonZero
                    ? (p.y * H - actualTotalH / 2 - sz * 0.7 - sz * 0.4)
                    : (p.y * H - sz * 0.8);
                const labelX = hasNonZero
                    ? (xMin + xMax) / 2
                    : (sorted.length >= 2
                        ? (fretX(frameLeftFret, p.scale, W) + fretX(frameRightFret, p.scale, W)) / 2
                        : fretX(sorted[0].f, p.scale, W));
                ctx.fillStyle = '#fff';
                ctx.font = `bold ${Math.max(14, sz * 0.45) | 0}px sans-serif`;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'bottom';
                fillTextReadable(tmpl.name, labelX, labelY);
            }

            const chordPositions = [];
            const hasMultipleNotes = sorted.length >= 2;

            sorted.forEach((cn, j) => {
                const x = fretX(cn.f, p.scale, W);
                const ny = p.y * H - actualTotalH / 2 + j * actualSpread;

                if (getTemplateFret(cn) === 0 && hasMultipleNotes && !_noteHasTechniqueFlags(cn)) {
                    const color = STRING_COLORS[cn.s] || '#888';
                    const dark = STRING_DIM[cn.s] || '#222';
                    const barH = sz;
                    const barLeft = fretX(frameLeftFret, p.scale, W);
                    const barRight = fretX(frameRightFret, p.scale, W);
                    ctx.fillStyle = dark;
                    roundRect(ctx, barLeft - 1, ny - barH / 2 - 1, barRight - barLeft + 2, barH + 2, 3);
                    ctx.fill();
                    ctx.fillStyle = color;
                    roundRect(ctx, barLeft, ny - barH / 2, barRight - barLeft, barH, 2);
                    ctx.fill();
                    const fontSize = Math.max(8, sz * 0.5) | 0;
                    ctx.fillStyle = '#fff';
                    ctx.font = `bold ${fontSize}px sans-serif`;
                    ctx.textAlign = 'center';
                    ctx.textBaseline = 'middle';
                    fillTextReadable('0', (barLeft + barRight) / 2, ny);
                } else {
                    drawNote(W, H, x, ny, p.scale, cn.s, cn.f, { ...cn, chord: true });
                }

                chordPositions.push({ s: cn.s, f: cn.f, bn: cn.bn || 0, x, y: ny, scale: p.scale });
            });

            const bent = chordPositions.filter(n => n.bn > 0);
            const unbent = chordPositions.filter(n => n.bn === 0);
            if (bent.length > 0 && unbent.length > 0 && sz >= 14) {
                for (const bn of bent) {
                    let closest = unbent[0];
                    for (const ub of unbent) {
                        if (Math.abs(ub.s - bn.s) < Math.abs(closest.s - bn.s)) closest = ub;
                    }
                    const x1 = bn.x, y1 = bn.y;
                    const x2 = closest.x, y2 = closest.y;
                    const midX = (x1 + x2) / 2 + sz * 0.5;
                    const midY = (y1 + y2) / 2;

                    ctx.save();
                    ctx.strokeStyle = '#60d0ff';
                    ctx.lineWidth = Math.max(2, sz / 12);
                    ctx.setLineDash([4, 4]);
                    ctx.beginPath();
                    ctx.moveTo(x1, y1);
                    ctx.quadraticCurveTo(midX, midY, x2, y2);
                    ctx.stroke();
                    ctx.setLineDash([]);
                    ctx.restore();

                    const labelSz = Math.max(10, sz * 0.3) | 0;
                    ctx.fillStyle = '#60d0ff';
                    ctx.font = `bold ${labelSz}px sans-serif`;
                    ctx.textAlign = 'center';
                    ctx.textBaseline = 'middle';
                    const cpX = (x1 + 2 * midX + x2) / 4;
                    const cpY = (y1 + 2 * midY + y2) / 4;
                    fillTextReadable('U', cpX + sz * 0.3, cpY);
                }
            }
        }
    }

    function drawFretNumbers(W, H) {
        const y = H * 0.97;
        const pad = 3;
        const lo = 0;
        const hi = Math.ceil(displayMaxFret);
        const anchor = getAnchorAt(currentTime);

        ctx.font = 'bold 20px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        for (let fret = lo; fret <= hi; fret++) {
            if (fret < 0) continue;
            const x = fretX(fret, 1.0, W);
            const inAnchor = fret >= anchor.fret && fret <= anchor.fret + anchor.width;
            ctx.fillStyle = inAnchor ? '#e8c040' : '#8a6830';
            fillTextReadable(String(fret), x, y);
        }
    }

    function drawLyrics(W, H) {
        if (!lyrics.length) return;

        const fontSize = Math.max(18, H * 0.028) | 0;
        const lineY = H * 0.04;

        if (!lyrics._lines) {
            const lines = [];
            let line = null, word = null;

            const flushWord = () => {
                if (word && word.length) line.words.push(word);
                word = null;
            };
            const flushLine = () => {
                flushWord();
                if (line && line.words.length) lines.push(line);
                line = null;
            };

            for (let i = 0; i < lyrics.length; i++) {
                const l = lyrics[i];
                const raw = l.w || '';
                const endsLine = raw.endsWith('+');
                const continuesWord = raw.endsWith('-');

                if (line && i > 0) {
                    const prev = lyrics[i - 1];
                    if (l.t - (prev.t + prev.d) > 4.0) flushLine();
                }

                if (!line) line = { words: [], start: l.t, end: l.t + l.d };
                if (!word) word = [];

                word.push(l);
                line.end = Math.max(line.end, l.t + l.d);

                if (!continuesWord) flushWord();
                if (endsLine) flushLine();
            }
            flushLine();

            lyrics._lines = lines;
        }

        const allLines = lyrics._lines;
        if (!allLines.length) return;

        let currentIdx = -1;
        for (let i = 0; i < allLines.length; i++) {
            if (allLines[i].start <= currentTime) currentIdx = i;
            else break;
        }
        if (currentIdx === -1) {
            if (allLines[0].start - currentTime > 2.0) return;
            currentIdx = 0;
        }

        const currentLine = allLines[currentIdx];
        const nextLine = allLines[currentIdx + 1] || null;
        const gapToNext = nextLine ? (nextLine.start - currentLine.end) : Infinity;

        if (currentTime > currentLine.end + 0.5 && gapToNext > 3.0) return;

        const linesToShow = [currentLine];
        if (nextLine && gapToNext <= 3.0) linesToShow.push(nextLine);

        const sylText = (s) => {
            const t = s.w || '';
            return (t.endsWith('+') || t.endsWith('-')) ? t.slice(0, -1) : t;
        };

        ctx.font = `bold ${fontSize}px sans-serif`;
        const spaceWidth = ctx.measureText(' ').width;
        const maxWidth = W * 0.8;

        const rows = [];
        for (const authoredLine of linesToShow) {
            let row = [], rowWidth = 0;
            for (const wordSyls of authoredLine.words) {
                const parts = [];
                let wordWidth = 0;
                for (const s of wordSyls) {
                    const text = sylText(s);
                    const w = ctx.measureText(text).width;
                    parts.push({ syl: s, text, width: w });
                    wordWidth += w;
                }
                const advance = wordWidth + spaceWidth;
                if (row.length > 0 && rowWidth + advance > maxWidth) {
                    rows.push(row);
                    row = []; rowWidth = 0;
                }
                row.push({ parts, advance });
                rowWidth += advance;
            }
            if (row.length) rows.push(row);
        }

        const rowHeight = fontSize + 6;
        const totalHeight = rows.length * rowHeight + 10;
        let bgWidth = 0;
        for (const row of rows) {
            const rw = row.reduce((s, w) => s + w.advance, 0) - spaceWidth;
            if (rw > bgWidth) bgWidth = rw;
        }
        bgWidth = Math.min(bgWidth + 30, W * 0.85);

        ctx.fillStyle = 'rgba(0,0,0,0.7)';
        roundRect(ctx, W/2 - bgWidth/2, lineY - 4, bgWidth, totalHeight, 8);
        ctx.fill();

        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';

        for (let r = 0; r < rows.length; r++) {
            const row = rows[r];
            const rowWidth = row.reduce((s, w) => s + w.advance, 0) - spaceWidth;
            let xPos = W/2 - rowWidth/2;
            const yPos = lineY + r * rowHeight + 2;

            for (const w of row) {
                for (const part of w.parts) {
                    const l = part.syl;
                    const isActive = currentTime >= l.t && currentTime < l.t + l.d;
                    const isPast = currentTime >= l.t + l.d;

                    if (isActive) {
                        ctx.fillStyle = '#4ae0ff';
                        ctx.font = `bold ${fontSize}px sans-serif`;
                    } else if (isPast) {
                        ctx.fillStyle = '#8899aa';
                        ctx.font = `normal ${fontSize}px sans-serif`;
                    } else {
                        ctx.fillStyle = '#556677';
                        ctx.font = `normal ${fontSize}px sans-serif`;
                    }

                    ctx.fillText(part.text, xPos, yPos);
                    xPos += part.width;
                }
                xPos += spaceWidth;
            }
        }
    }

    function roundRect(ctx, x, y, w, h, r) {
        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.lineTo(x + w - r, y);
        ctx.quadraticCurveTo(x + w, y, x + w, y + r);
        ctx.lineTo(x + w, y + h - r);
        ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
        ctx.lineTo(x + r, y + h);
        ctx.quadraticCurveTo(x, y + h, x, y + h - r);
        ctx.lineTo(x, y + r);
        ctx.quadraticCurveTo(x, y, x + r, y);
        ctx.closePath();
    }

    function bsearch(arr, time) {
        let lo = 0, hi = arr.length;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (arr[mid].t < time) lo = mid + 1;
            else hi = mid;
        }
        return lo;
    }
    function bsearchChords(arr, time) {
        let lo = 0, hi = arr.length;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (arr[mid].t < time) lo = mid + 1;
            else hi = mid;
        }
        return lo;
    }

    const CHAIN_GAP_THRESHOLD = 0.5;
    const CHAIN_RENDER_FULL_MAX = 4;
    const CHORD_FRAME_FRETS = 4;

    const FRETLINE_TARGET_OFFSET = -0.25;
    const FRETLINE_WINDOW_BEFORE = 0.1;
    const FRETLINE_WINDOW_AFTER = 0.3;

    const REPEAT_BOX_FILL = 'rgba(48, 80, 128, 0.06)';
    const REPEAT_BOX_BAR = '#50a0dc';
    const MUTE_BOX_STROKE = '#6060809b';
    const MUTE_BOX_BAR = '#606080d1';

    function _resetChordRenderState() {
        _lastChordOnFretLine = null;
        _chordFretLineNotes = [];
        _frameMismatchWarned.clear();
        _chordRenderCacheSrc = null;
        _chordRenderCacheInverted = null;
    }

    function _noteHasTechniqueFlags(n) {
        if (n.bn || n.ho || n.po || n.tp || n.pm || n.tr || n.ac || n.hm || n.hp || n.mt) return true;
        if (typeof n.sl === 'number' && n.sl >= 0) return true;
        if (typeof n.slu === 'number' && n.slu >= 0) return true;
        return false;
    }
    function _chordHasTechniqueFlags(ch) {
        const notes = ch.notes;
        for (let i = 0; i < notes.length; i++) {
            if (_noteHasTechniqueFlags(notes[i])) return true;
        }
        return false;
    }

    function getChordTemplateInfo(chordId, chordTemplates) {
        const tmpl = chordTemplates[chordId];
        const tmplFrets = tmpl && tmpl.frets ? tmpl.frets : [];
        const getTemplateFret = (cn) => cn.s < tmplFrets.length ? tmplFrets[cn.s] : cn.f;
        const isOpen = (cn) => getTemplateFret(cn) === 0;
        return { tmpl, tmplFrets, getTemplateFret, isOpen };
    }

    function _ensureChordRenderCache(src) {
        if (_chordRenderCacheSrc === src && _chordRenderCacheInverted === _inverted) return;
        _chordRenderCacheSrc = src;
        _chordRenderCacheInverted = _inverted;

        let chainStart = 0;
        for (let i = 0; i <= src.length; i++) {
            const breakHere = (i === src.length) ||
                (i > chainStart && (src[i].id !== src[i - 1].id ||
                    Math.abs(src[i].t - src[i - 1].t) >= CHAIN_GAP_THRESHOLD));
            if (breakHere && i > chainStart) {
                const len = i - chainStart;
                for (let k = chainStart; k < i; k++) {
                    const chainIndex = k - chainStart;
                    const hasTechniques = _chordHasTechniqueFlags(src[k]);
                    _chordRenderInfo.set(src[k], {
                        chainIndex,
                        chainLen: len,
                        isFull: len < CHAIN_RENDER_FULL_MAX || chainIndex === 0 || hasTechniques,
                        baseFret: 0,
                    });
                }
                chainStart = i;
            }
        }

        for (let i = 0; i < src.length; i++) {
            const ch = src[i];
            const info = _chordRenderInfo.get(ch);
            const { isOpen } = getChordTemplateInfo(ch.id, chordTemplates);
            const sortedNotes = [...ch.notes].sort((a, b) => _inverted ? b.s - a.s : a.s - b.s);
            const nonZero = sortedNotes.filter(cn => !isOpen(cn));
            if (nonZero.length >= 1) {
                info.baseFret = Math.min(...nonZero.map(cn => cn.f));
            } else if (i > 0) {
                const prevInfo = _chordRenderInfo.get(src[i - 1]);
                info.baseFret = prevInfo ? prevInfo.baseFret : 0;
            } else {
                info.baseFret = 0;
            }
        }
    }

    function _computeChordBox(p, H, W, sorted, sz, actualSpread, baseFret) {
        const actualTotalH = actualSpread * Math.max(0, sorted.length - 1);
        const yCenter = p.y * H;
        const boxTop = yCenter - actualTotalH / 2 - sz * 0.5;
        const boxBottom = boxTop + Math.max(sz, actualTotalH + sz);
        const boxX = fretX(baseFret, p.scale, W);
        const boxW = fretX(baseFret + CHORD_FRAME_FRETS, p.scale, W) - boxX;
        return { boxX, boxW, boxTop, boxH: boxBottom - boxTop };
    }

    function _updateFretLinePreview(src, lo, hi) {
        const targetTime = currentTime + FRETLINE_TARGET_OFFSET;
        let activeChord = null;
        let activeNotesOnFret = [];
        let bestChordTime = -Infinity;

        for (let i = lo; i < hi; i++) {
            const ch = src[i];
            if (ch.t >= targetTime - FRETLINE_WINDOW_BEFORE &&
                ch.t < targetTime + FRETLINE_WINDOW_AFTER &&
                ch.t > bestChordTime) {
                bestChordTime = ch.t;
                activeChord = ch;
                const { isOpen } = getChordTemplateInfo(ch.id, chordTemplates);
                const nonZero = ch.notes.filter(cn => !isOpen(cn));
                activeNotesOnFret = nonZero.length >= 1 ? nonZero.map(cn => ({ s: cn.s, f: cn.f })) : [];
            }
        }

        if (activeChord === null) {
            for (let i = lo; i < hi; i++) {
                const ch = src[i];
                const p = project(ch.t - currentTime);
                if (!p) continue;
                activeChord = ch;
                const { isOpen } = getChordTemplateInfo(ch.id, chordTemplates);
                const nonZero = ch.notes.filter(cn => !isOpen(cn));
                activeNotesOnFret = nonZero.length >= 1 ? nonZero.map(cn => ({ s: cn.s, f: cn.f })) : [];
                break;
            }
        }

        if (activeChord !== _lastChordOnFretLine) {
            _chordFretLineNotes = activeNotesOnFret;
            _lastChordOnFretLine = activeChord;
        }
    }

    function _drawFretLineChordPreview(W, H) {
        if (_chordFretLineNotes.length === 0) return;
        const strTop = H * 0.83;
        const strBot = H * 0.95;
        const noteSize = Math.max(14, H * 0.033);
        const fontSize = Math.max(11, H * 0.027) | 0;
        ctx.font = `bold ${fontSize}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        for (const cn of _chordFretLineNotes) {
            const yi = _inverted ? 5 - cn.s : cn.s;
            const syl = strTop + (yi / 5) * (strBot - strTop);
            const fretXPos = fretX(cn.f, 1, W);
            ctx.fillStyle = STRING_COLORS[cn.s] || '#888';
            ctx.beginPath();
            ctx.arc(fretXPos, syl, noteSize / 2, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = '#fff';
            fillTextReadable(String(cn.f), fretXPos, syl);
        }
    }

    function _rebuildMasteryFilter() {
        if (_phrases === null || _phrases.length === 0) {
            _filteredNotes = null;
            _filteredChords = null;
            _filteredAnchors = null;
            return;
        }
        const outNotes = [];
        const outChords = [];
        const outAnchors = [];
        for (const p of _phrases) {
            const n = p.levels.length;
            if (n === 0) continue;
            const idx = Math.min(n - 1, Math.floor(_mastery * n));
            const lv = p.levels[idx];
            for (const x of lv.notes)   outNotes.push(x);
            for (const x of lv.chords)  outChords.push(x);
            for (const x of lv.anchors) outAnchors.push(x);
        }
        _filteredNotes = outNotes;
        _filteredChords = outChords;
        _filteredAnchors = outAnchors;
    }

    const api = {
        init(canvasEl, container) {
            canvas = canvasEl;
            _resizeContainer = container || null;
            this.resize();
            _setRenderer(_renderer || _defaultRenderer);
            if (_resizeHandler) window.removeEventListener('resize', _resizeHandler);
            _resizeHandler = () => this.resize();
            window.addEventListener('resize', _resizeHandler);
            ready = false;
            notes = []; chords = []; beats = []; sections = []; anchors = []; chordTemplates = []; lyrics = []; toneChanges = []; toneBase = "";
            stringCount = 6;
            _phrases = null;
            _filteredNotes = null;
            _filteredChords = null;
            _filteredAnchors = null;
            _resetChordRenderState();
        },

        resize() {
            if (!canvas) return;
            let w, h;
            if (_resizeContainer) {
                const rect = _resizeContainer.getBoundingClientRect();
                w = rect.width;
                h = rect.height;
            } else {
                const controls = document.getElementById('player-controls');
                const controlsH = controls ? controls.offsetHeight : 50;
                w = document.documentElement.clientWidth;
                h = document.documentElement.clientHeight - controlsH;
            }
            canvas.style.width = w + 'px';
            canvas.style.height = h + 'px';
            canvas.width = Math.round(w * _renderScale);
            canvas.height = Math.round(h * _renderScale);
            if (_renderer && _rendererInited && typeof _renderer.resize === 'function') {
                try { _renderer.resize(canvas.width, canvas.height); }
                catch (e) { console.error('renderer resize:', e); }
            }
        },

        setRenderScale(scale) {
            _renderScale = Math.max(0.25, Math.min(1, scale));
            localStorage.setItem('renderScale', _renderScale);
            this.resize();
        },

        getRenderScale() { return _renderScale; },

        getInverted() { return _inverted; },
        setInverted(v) { _inverted = v; localStorage.setItem('invertHighway', v); },
        setLefty(on) {
            _lefty = !!on;
            localStorage.setItem('lefty', _lefty ? '1' : '0');
        },

        getLefty() { return _lefty; },

        setMastery(fraction) {
            const next = Number(fraction);
            if (!Number.isFinite(next)) return;
            _mastery = Math.max(0, Math.min(1, next));
            _rebuildMasteryFilter();
        },
        getMastery() { return _mastery; },
        hasPhraseData() { return !!(_phrases && _phrases.length > 0); },

        connect(wsUrl, opts = {}) {
            _connectOpts = opts;
            ws = new WebSocket(wsUrl);
            ws.onclose = () => { console.log('WS closed'); };
            ws.onerror = (e) => { console.error('WS error', e); };
            ws.onmessage = (ev) => {
                const msg = JSON.parse(ev.data);
                if (msg.error) {
                    console.error('Server error:', msg.error);
                    if (opts.onError) opts.onError(msg.error);
                    else alert('Error: ' + msg.error);
                    return;
                }
                switch (msg.type) {
                    case 'loading':
                        console.log('Loading:', msg.stage);
                        break;
                    case 'song_info':
                        songInfo = msg;
                        const MAX_STRINGS = 8;
                        let _sc;
                        if (typeof msg.stringCount === 'number' && msg.stringCount > 0) {
                            _sc = msg.stringCount;
                        } else if (Array.isArray(msg.tuning) && msg.tuning.length > 0) {
                            _sc = msg.tuning.length;
                        } else {
                            _sc = 6;
                        }
                        const _scTrunc = Number.isFinite(_sc) ? Math.trunc(_sc) : 1;
                        stringCount = Math.max(1, Math.min(MAX_STRINGS, _scTrunc));
                        if (opts.onSongInfo) {
                            opts.onSongInfo(msg);
                        } else {
                            document.getElementById('hud-artist').textContent = msg.artist;
                            document.getElementById('hud-title').textContent = msg.title;
                            document.getElementById('hud-arrangement').textContent = msg.arrangement;

                            const existingAudioErr = document.getElementById('audio-error-banner');
                            if (existingAudioErr) existingAudioErr.remove();

                            if (!msg.audio_url && msg.audio_error) {
                                const banner = document.createElement('div');
                                banner.id = 'audio-error-banner';
                                banner.className = 'fixed top-4 left-1/2 -translate-x-1/2 z-[300] bg-red-900/95 border border-red-700 text-red-100 rounded-lg px-4 py-3 max-w-2xl shadow-xl';
                                banner.innerHTML = `
                                    <div class="flex items-start gap-3">
                                        <span class="text-xl leading-none">⚠</span>
                                        <div class="flex-1">
                                            <div class="font-semibold text-sm">Audio unavailable</div>
                                            <div class="text-xs text-red-200 mt-1"></div>
                                        </div>
                                        <button class="text-red-300 hover:text-white text-lg leading-none" aria-label="Dismiss">✕</button>
                                    </div>`;
                                banner.querySelector('.text-xs').textContent = msg.audio_error;
                                banner.querySelector('button').addEventListener('click', () => banner.remove());
                                document.body.appendChild(banner);
                            }

                            if (msg.audio_url) {
                                const audio = document.getElementById('audio');
                                if (!audio.src || !audio.src.includes(msg.audio_url.split('/').pop())) {
                                    audio.src = msg.audio_url;
                                    audio.load();

                                    let overlay = document.getElementById('audio-buffer-overlay');
                                    if (!overlay) {
                                        overlay = document.createElement('div');
                                        overlay.id = 'audio-buffer-overlay';
                                        overlay.className = 'fixed inset-0 z-[200] flex items-center justify-center bg-black/60 backdrop-blur-sm';
                                        overlay.innerHTML = `
                                            <div class="bg-dark-700 border border-gray-700 rounded-2xl p-6 w-72 text-center shadow-2xl">
                                                <div class="text-sm text-gray-300 mb-3">Loading audio...</div>
                                                <div style="height:6px;background:#1a1a2e;border-radius:999px;overflow:hidden">
                                                    <div id="audio-buffer-bar" style="height:100%;background:linear-gradient(90deg,#4080e0,#60a0ff);border-radius:999px;width:0%;transition:width 0.3s"></div>
                                                </div>
                                                <div class="text-xs text-gray-500 mt-2" id="audio-buffer-pct">0%</div>
                                            </div>`;
                                        document.body.appendChild(overlay);
                                    }

                                    const bar = document.getElementById('audio-buffer-bar');
                                    const pct = document.getElementById('audio-buffer-pct');

                                    const MIN_BUFFER_SECS = 30;

                                    function onProgress() {
                                        if (audio.buffered.length > 0 && audio.duration > 0) {
                                            const loaded = audio.buffered.end(audio.buffered.length - 1);
                                            const p = Math.round((loaded / audio.duration) * 100);
                                            if (bar) bar.style.width = p + '%';
                                            if (pct) pct.textContent = p + '%';
                                            if (loaded >= MIN_BUFFER_SECS || loaded >= audio.duration) {
                                                cleanup();
                                            }
                                        }
                                    }

                                    function cleanup() {
                                        audio.removeEventListener('progress', onProgress);
                                        audio.removeEventListener('canplaythrough', cleanup);
                                        const ol = document.getElementById('audio-buffer-overlay');
                                        if (ol) ol.remove();
                                    }

                                    audio.addEventListener('progress', onProgress);
                                    audio.addEventListener('canplaythrough', cleanup, { once: true });
                                }
                            }
                            if (msg.arrangements) {
                                const sel = document.getElementById('arr-select');
                                sel.innerHTML = msg.arrangements.map(a =>
                                    `<option value="${a.index}" ${a.index === msg.arrangement_index ? 'selected' : ''}>${a.name} (${a.notes})</option>`
                                ).join('');
                            }
                        }
                        if (window.slopsmith) {
                            const wsPath = ws.url.split('/ws/highway/')[1] || '';
                            const filename = decodeURIComponent(wsPath.split('?')[0]);
                            window.slopsmith.currentSong = {
                                filename,
                                title: msg.title,
                                artist: msg.artist,
                                duration: msg.duration,
                                arrangement: msg.arrangement,
                                arrangementIndex: msg.arrangement_index,
                                arrangements: msg.arrangements || [],
                                tuning: msg.tuning,
                                capo: msg.capo,
                                format: msg.format,
                            };
                            window.slopsmith.emit('song:loaded', window.slopsmith.currentSong);
                        }
                        break;
                    case 'beats': beats = msg.data; break;
                    case 'sections': sections = msg.data; break;
                    case 'anchors':
                        anchors = msg.data;
                        if (anchors.length) {
                            displayMaxFret = Math.max(anchors[0].fret + anchors[0].width + 3, 8);
                        }
                        break;
                    case 'chord_templates': chordTemplates = msg.data; break;
                    case 'lyrics': lyrics = msg.data; break;
                    case 'tone_changes': toneChanges = msg.data; toneBase = msg.base || ""; break;
                    case 'notes': notes = notes.concat(msg.data); break;
                    case 'chords': chords = chords.concat(msg.data); break;
                    case 'phrases':
                        if (_phrases === null) _phrases = [];
                        for (const p of msg.data) _phrases.push(p);
                        break;
                    case 'ready':
                        ready = true;
                        _rebuildMasteryFilter();
                        console.log(`Highway ready: ${notes.length} notes, ${chords.length} chords` +
                            (_phrases !== null ? `, ${_phrases.length} phrases (mastery ${Math.round(_mastery * 100)}%)` : ""));
                        if (!animFrame) draw();
                        if (api._onReady) api._onReady();
                        if (window.slopsmith) {
                            window.slopsmith.emit('song:ready', {
                                hasPhraseData: api.hasPhraseData(),
                            });
                        }
                        break;
                }
            };
        },

        setTime(t) { chartTime = t; currentTime = t + avOffsetSec; },
        setAvOffset(ms) { avOffsetSec = (Number(ms) || 0) / 1000; currentTime = chartTime + avOffsetSec; },
        getAvOffset() { return avOffsetSec * 1000; },

        getBPM(t) {
            if (beats.length < 2) return 120;
            let closest = 0;
            for (let i = 1; i < beats.length; i++) {
                if (Math.abs(beats[i].time - t) < Math.abs(beats[closest].time - t)) closest = i;
            }
            const start = Math.max(0, closest - 2);
            const end = Math.min(beats.length - 1, closest + 2);
            let sum = 0, count = 0;
            for (let i = start; i < end; i++) {
                sum += beats[i + 1].time - beats[i].time;
                count++;
            }
            return count > 0 ? 60 / (sum / count) : 120;
        },

        getBeats() { return beats; },
        getTime() { return chartTime; },
        getNotes() { return notes; },
        getChords() { return chords; },
        getChordTemplates() { return chordTemplates; },
        getToneChanges() { return toneChanges; },
        getToneBase() { return toneBase; },
        getSections() { return sections; },
        getSongInfo() { return songInfo; },
        getStringCount() { return stringCount; },
        addDrawHook(fn) { _drawHooks.push(fn); },
        removeDrawHook(fn) { _drawHooks = _drawHooks.filter(h => h !== fn); },
        project(tOffset) { return project(tOffset); },
        fretX(fret, scale, w) { return fretX(fret, scale, w); },

        fillTextUnmirrored(text, x, y) { fillTextReadable(text, x, y); },

        toggleLyrics() {
            showLyrics = !showLyrics;
            localStorage.setItem('showLyrics', String(showLyrics));
            if (_onLyricsChange) _onLyricsChange(showLyrics);
        },

        getLyricsVisible() { return showLyrics; },
        setLyricsVisible(v) {
            showLyrics = !!v;
            if (_onLyricsChange) _onLyricsChange(showLyrics);
        },
        setOnLyricsChange(fn) { _onLyricsChange = fn; },

        reconnect(filename, arrangement) {
            if (ws) { ws.close(); ws = null; }
            ready = false;
            notes = []; chords = []; beats = []; sections = []; anchors = []; chordTemplates = []; lyrics = []; toneChanges = []; toneBase = "";
            stringCount = 6;
            _phrases = null;
            _filteredNotes = null;
            _filteredChords = null;
            _filteredAnchors = null;
            _resetChordRenderState();
            const arrParam = arrangement !== undefined ? `?arrangement=${arrangement}` : '';
            const decoded = decodeURIComponent(filename);
            const wsUrl = `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/ws/highway/${decoded}${arrParam}`;
            console.log('reconnect:', wsUrl);
            this.connect(wsUrl, _connectOpts);
        },

        stop() {
            if (animFrame) { cancelAnimationFrame(animFrame); animFrame = null; }
            if (ws) { ws.close(); ws = null; }
            if (_resizeHandler) {
                window.removeEventListener('resize', _resizeHandler);
                _resizeHandler = null;
            }
            _destroyCurrentIfInited();
            ready = false;
        },

        setRenderer(r) { _setRenderer(r); },
    };
    return api;
}
const highway = createHighway();
window.highway = highway;
highway.setOnLyricsChange(function(visible) {
    const btn = document.getElementById('btn-lyrics');
    if (btn) {
        btn.textContent = visible ? 'Lyrics \u2713' : 'Lyrics \u2717';
        btn.className = visible
            ? 'px-3 py-1.5 bg-purple-900/40 hover:bg-purple-900/60 rounded-lg text-xs text-purple-300 transition'
            : 'px-3 py-1.5 bg-dark-600 hover:bg-dark-500 rounded-lg text-xs text-gray-500 transition';
    }
});
