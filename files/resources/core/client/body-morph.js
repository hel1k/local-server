// Local, temporary whole-ped scaling. No outfit edits and no networked transforms.
const len = v => Math.hypot(v.x, v.y, v.z);
function axis(v, size) {
    const n = len(v);
    if (!Number.isFinite(n) || n < 0.001) throw Error('Invalid ped axis');
    return [v.x * size / n, v.y * size / n, v.z * size / n];
}

function matrix(value) {
    // The alt native returns [result, forward, right, up, position].
    const [f, r, u, p] = Array.isArray(value) ? value.slice(-4)
        : [value.forwardVector, value.rightVector, value.upVector, value.position];
    for (const v of [f, r, u, p]) {
        if (!v || ![v.x, v.y, v.z].every(Number.isFinite)) throw Error('Unexpected matrix format');
    }
    return { f, r, u, p };
}

export function inspectMatrix(player, native) {
    if (!player?.scriptID) throw Error('Wait for spawn');
    const id = player.scriptID;
    const read = typeof native.getEntityMatrix === 'function'
        ? () => matrix(native.getEntityMatrix(id, undefined, undefined, undefined, undefined))
        : typeof player.getMatrix === 'function' ? () => matrix(player.getMatrix()) : null;
    if (!read) throw Error('No matrix reader');
    const base = read();
    for (const v of [base.f, base.r, base.u]) axis(v, 1);
    // Only try known calling conventions, and only on explicit preview input.
    let name, write;
    if (typeof native.setEntityMatrix === 'function' && [0, 13].includes(native.setEntityMatrix.length)) {
        name = 'native.setEntityMatrix';
        write = (f, r, u, p) => native.setEntityMatrix(id, ...f, ...r, ...u, p.x, p.y, p.z);
    } else if (typeof player.setMatrix === 'function' && [0, 1].includes(player.setMatrix.length)) {
        name = 'player.setMatrix';
        write = (f, r, u, p) => player.setMatrix([...r, 0, ...f, 0, ...u, 0, p.x, p.y, p.z, 0]);
    }
    return { id, model: player.model, name, read, write };
}

function candidates(obj) {
    const names = new Set();
    for (let proto = obj; proto && proto !== Object.prototype; proto = Object.getPrototypeOf(proto)) {
        for (const k of Object.getOwnPropertyNames(proto)) {
            if (/^(get|set|reset)?(ped|player|entity|model|bone|pedBone|entityBone|body|skeleton|character)?(matrix|scale|scaling|morph|bodyType|boneTransform|bodyShape|vertexShader)$/i.test(k)) {
                const f = Object.getOwnPropertyDescriptor(proto, k)?.value;
                names.add(typeof f === 'function' ? k + '/' + f.length : k);
            }
        }
    }
    return [...names].sort().join(',') || '-';
}

export function installBodyMorph(alt, native, view) {
    let adapter, tick = null, target, dirty = false, verified = false;
    let lastValid, reported = false;
    const samePed = () => adapter && alt.Player.local?.scriptID === adapter.id && alt.Player.local.model === adapter.model;
    function status(enabled, message) {
        view.emit('morph:status', enabled, message);
    }
    function report(message) {
        reported = true;
        alt.log('[morph] ' + message);
        alt.emitServer('morph:report', message.slice(0, 500));
    }
    function stop() {
        if (tick !== null) alt.clearEveryTick(tick);
        tick = null;
        verified = false;
        if (!dirty) return;
        dirty = false;
        if (!samePed()) return;
        try {
            let current;
            try { current = adapter.read(); } catch { current = lastValid; }
            const { f, r, u, p } = current;
            adapter.write(axis(f, 1), axis(r, 1), axis(u, 1), p);
            const restored = adapter.read();
            if ([restored.f, restored.r, restored.u].some(v => Math.abs(len(v) - 1) > 0.004)) {
                throw Error('Scale did not return to 1');
            }
        } catch (e) {
            report('Reset failed: ' + e.message);
            view.emit('chat:msg', '* Body Morph reset failed. Respawn to restore the ped.');
        }
    }
    function close() {
        stop();
        adapter = null;
    }
    function probe(preview = true) {
        if (preview) close();
        let result;
        let message;
        try {
            result = inspectMatrix(alt.Player.local, native);
            message = result.write ? 'Ready to test ' + result.name : 'Read only. No supported matrix setter.';
        } catch (e) {
            message = e.message;
        }
        if (preview) {
            adapter = result;
            status(Boolean(adapter?.write), message);
        }
        try {
            report(message + ' | player=' + candidates(alt.Player.local) + ' | alt=' + candidates(alt)
                + ' | native=' + candidates(native));
        } catch (e) { alt.log('[morph] ' + e.message); }
    }
    function update() {
        try {
            if (!samePed()) throw Error('Ped changed. Recheck.');
            if (alt.Player.local.vehicle || native.isEntityDead(adapter.id, false)) throw Error('Test on foot. Recheck.');
            const { f, r, u, p } = adapter.read();
            const [w, d, h] = target;
            const forward = axis(f, d), right = axis(r, w), up = axis(u, h);
            lastValid = { f, r, u, p };
            dirty = true;
            if (adapter.write(forward, right, up, p) === false) throw Error('Matrix write declined');
            if (!verified) {
                const after = adapter.read();
                const match = (v, a) => Math.hypot(v.x - a[0], v.y - a[1], v.z - a[2]) < 0.004;
                if (!match(after.f, forward) || !match(after.r, right) || !match(after.u, up)
                    || !match(after.p, [p.x, p.y, p.z])) throw Error('Matrix readback mismatch');
                verified = true;
                status(true, 'Matrix readback OK. Check the outfit.');
            }
        } catch (e) {
            close();
            status(false, e.message);
            report('Preview stopped: ' + e.message);
        }
    }
    view.on('morph:probe', () => probe());
    // One read-only report even if the user never opens Creator.
    function checkOnce() {
        if (!reported && !adapter && alt.Player.local?.scriptID) probe(false);
    }
    alt.setTimeout(checkOnce, 3500);
    view.on('morph:close', close);
    view.on('ui:closed', close);
    view.on('morph:apply', (w, d, h) => {
        if (!adapter?.write || ![w, d, h].every(Number.isFinite)
            || w < 0.8 || w > 1.3 || d < 0.75 || d > 1.4 || h < 0.9 || h > 1.1) return;
        if (w === 1 && d === 1 && h === 1) {
            stop();
            status(true, 'Default size');
            return;
        }
        target = [w, d, h];
        verified = false;
        if (tick === null) tick = alt.everyTick(update);
    });
    alt.on('resourceStop', close);
    alt.on('spawned', () => {
        if (adapter) status(false, 'Ped changed. Recheck.');
        close();
        if (!reported) alt.setTimeout(checkOnce, 1200);
    });
}
