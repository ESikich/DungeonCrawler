/** =========================
 *  Entity Component System - Complete Final Version
 *  ========================= */

// ECS Module with private state and public API
Game.ECS = (function() {
    'use strict';
    
    // Private data (only accessible within this module)
    let nextEntityId = 1;
    let entities = new Set();
    // type -> Map(eid -> data). A Map per type stays compact as entities come
    // and go; an object keyed by id falls into slow dictionary mode on delete.
    let components = {};
    // Query results by their types, built once and reused until an entity
    // gains or loses a component. Frozen: callers share them, so they must
    // not change one, and an entity destroyed mid-loop leaves the array they
    // hold alone (the next query builds a new one).
    const queries = new Map();
    const NONE = Object.freeze([]);

    function queryKey(types) {
        return types.length === 1 ? types[0] : types.join('\u0001');
    }
    
    // Public API
    return {
        // Entity management
        createEntity() {
            const id = nextEntityId++;
            entities.add(id);
            return id;
        },
        
        destroyEntity(eid) {
            entities.delete(eid);
            for (const type in components) components[type].delete(eid);
            queries.clear();
        },
        
        // Component management
        addComponent(eid, type, data) {
            const store = this.createComponentType(type);
            // Queries go by whether a component is there (truthy), so only a
            // change in that makes them stale.
            if (!store.get(eid) !== !data) queries.clear();
            store.set(eid, data);
        },
        
        getComponent(eid, type) {
            const store = components[type];
            return (store && store.get(eid)) || null;
        },
        
        hasComponent(eid, type) {
            return !!this.getComponent(eid, type);
        },
        
        createComponentType(type) {
            return components[type] || (components[type] = new Map());
        },
        
        /**
         * Every entity with all of `types`, in the order they were made.
         * Shared and frozen: copy it to change it.
         */
        getEntitiesWith(types) {
            const key = queryKey(types);
            let out = queries.get(key);
            if (out) return out;
            const stores = [];
            for (let t = 0; t < types.length; t++) {
                const store = components[types[t]];
                if (!store) { queries.set(key, NONE); return NONE; }
                stores.push(store);
            }
            out = [];
            for (const eid of entities) {
                let all = true;
                for (let t = 0; t < stores.length && all; t++) all = !!stores[t].get(eid);
                if (all) out.push(eid);
            }
            out = out.length ? Object.freeze(out) : NONE;
            queries.set(key, out);
            return out;
        },
        
        /** The entities standing on (x, y), in the order they were made. */
        getEntitiesAt(x, y) {
            const list = this.getEntitiesWith(['position']);
            const positions = components.position;
            let out = NONE;
            for (let i = 0; i < list.length; i++) {
                const p = positions.get(list[i]);
                if (p.x === x && p.y === y) {
                    if (out === NONE) out = [];
                    out.push(list[i]);
                }
            }
            return out;
        },
        
        // System management
        reset() {
            nextEntityId = 1;
            entities.clear();
            components = {};
            queries.clear();
        },

        /**
         * Every entity with its components (the objects themselves, not
         * copies), and the next id: for the saved game (see Game.Save).
         */
        snapshot() {
            const list = [];
            entities.forEach(eid => {
                const parts = {};
                for (const type in components) {
                    const store = components[type];
                    const data = store.get(eid);
                    if (data !== undefined) parts[type] = data;
                }
                list.push([eid, parts]);
            });
            return {nextEntityId, entities: list};
        },

        /** Put back a snapshot(), ids and all, in place of every entity. */
        restore(snapshot) {
            this.reset();
            for (const [eid, parts] of snapshot.entities) {
                entities.add(eid);
                for (const type in parts) this.addComponent(eid, type, parts[type]);
            }
            nextEntityId = snapshot.nextEntityId;
        },
        
        // Debug/utility methods
        getEntityCount() {
            return entities.size;
        },
        
        getComponentTypes() {
            return Object.keys(components);
        },
        
        getAllEntities() {
            return Array.from(entities);
        }
    };
})();
