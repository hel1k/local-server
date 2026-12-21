import fs from 'fs';
import path from 'path';

// The manager builds the catalog from active DLCs on each server start.
// Patches to stock weapons provide components, but aren't new weapons.
export function readWeaponCatalog(root, hashName) {
    const mods = new Map();
    let weapons;
    try {
        ({ weapons } = JSON.parse(fs.readFileSync(path.join(root, 'dlccatalog.json'), 'utf8')));
    } catch { return { mods, custom: [] }; }

    for (const [key, components] of Object.entries(weapons ?? {})) {
        if (!/^weapon_\w+$/i.test(key) || !Array.isArray(components)) continue;
        const name = key.toLowerCase();
        const hash = hashName(name) >>> 0;
        const entry = mods.get(hash) ?? { name, components: [] };
        for (const id of components) {
            if (typeof id !== 'string' || !/^component_\w+$/i.test(id)) continue;
            const component = id.toUpperCase();
            if (!entry.components.includes(component)) entry.components.push(component);
        }
        mods.set(hash, entry);
    }

    const stock = new Set();
    try {
        // Platform records store a uint32 hash, a one-byte length and the name.
        const data = fs.readFileSync(path.join(root, 'data', 'weaponmodels.bin'));
        for (const { index, 0: name } of data.toString('latin1').matchAll(/WEAPON_[A-Z0-9_]+/g)) {
            if (index >= 5 && data[index - 1] === name.length) stock.add(data.readUInt32LE(index - 5));
        }
    } catch { /* Older installs can still list the DLC declarations. */ }
    const custom = [];
    for (const [hash, { name }] of mods) {
        if (!stock.has(hash)) custom.push({ name, hash: '0x' + hash.toString(16).toUpperCase().padStart(8, '0') });
    }
    custom.sort((a, b) => a.name.localeCompare(b.name));
    return { mods, custom };
}
