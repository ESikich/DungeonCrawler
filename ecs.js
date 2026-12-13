/** =========================
 *  Entity Component System - Complete Final Version
 *  ========================= */

// ECS Module with private state and public API
Game.ECS = (function() {
    'use strict';
    
    // Private data (only accessible within this module)
    let nextEntityId = 1;
    let entities = new Set();
    let components = {};
    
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
            for (const componentType in components) {
                if (components[componentType] && 
                    components[componentType][eid] !== undefined) {
                    delete components[componentType][eid];
                }
            }
        },
        
        // Component management
        addComponent(eid, type, data) {
            this.createComponentType(type);
            components[type][eid] = data;
        },
        
        getComponent(eid, type) {
            return (components[type] && components[type][eid]) || null;
        },
        
        hasComponent(eid, type) {
            return !!this.getComponent(eid, type);
        },
        
        createComponentType(type) {
            if (!components[type]) {
                components[type] = {};
            }
        },
        
        // Query system
        getEntitiesWith(types) {
            const out = [];
            entities.forEach(eid => {
                if (types.every(type => this.hasComponent(eid, type))) {
                    out.push(eid);
                }
            });
            return out;
        },
        
        getEntitiesAt(x, y) {
            const out = [];
            const list = this.getEntitiesWith(['position']);
            for (let i = 0; i < list.length; i++) {
                const p = this.getComponent(list[i], 'position');
                if (p && p.x === x && p.y === y) out.push(list[i]);
            }
            return out;
        },
        
        // System management
        reset() {
            nextEntityId = 1;
            entities.clear();
            components = {};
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
                    if (components[type][eid] !== undefined) parts[type] = components[type][eid];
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
