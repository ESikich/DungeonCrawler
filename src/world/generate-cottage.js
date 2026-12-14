// Project a position on the wall's outer edge inward to the given depth.
function cottageBayEdge(width, depth, bay) {
  return depth + Math.round((width - 2*depth - 2) * bay / Math.round(width/34));
}

// Coordinates and reserved footprints use the demo's 32-pixel tile grid.
function generateCottage(seed, {requireFireplace = false} = {}) {
  let state = seed >>> 0;
  function pick(count) {
    state = (state + 0x6d2b79f5) >>> 0;
    let n = Math.imul(state ^ (state >>> 15), state | 1);
    n ^= n + Math.imul(n ^ (n >>> 7), n | 61);
    return Math.floor(((n ^ (n >>> 14)) >>> 0) / 4294967296 * count);
  }
  const count = 1 + pick(3);
  const frontHall = count === 3 && pick(2) === 0;
  const w = (count === 1 ? 9 : 13) + pick(2);
  const h = (count === 1 ? 8 : count === 2 ? 9 : 12) + pick(2);
  const grid = Array.from({length:h}, (_,y) => Array.from({length:w}, (_,x) =>
    x === 0 || x === w-1 || y === 0 || y === h-1 ? '#' : '.'));
  // Bounds are inclusive. The common room always owns the exterior door.
  let dining = [1,1,w-2,h-2], sleeping = dining, lounge = dining;

  function partition(vertical, fixed, start, end) {
    const opening = start + 1 + pick(end-start-2);
    for (let i=start;i<=end;i++) {
      const tile = i === opening || i === opening+1 ? '+' : '#';
      if (vertical) grid[i][fixed] = tile;
      else grid[fixed][i] = tile;
    }
  }
  let split = 0;
  if (count > 1) {
    split = 6 + pick(w-12);
    const cross = 5 + pick(2);
    const leftCommon = pick(2) === 0;
    const left = [1,1,split-1,h-2], right = [split+1,1,w-2,h-2];
    if (frontHall) {
      dining = [1,cross+1,w-2,h-2];
      sleeping = leftCommon ? right : left;
      lounge = leftCommon ? left : right;
      sleeping[3] = lounge[3] = cross-1;
      for (let y=1;y<=cross;y++) grid[y][split] = '#';
      partition(false,cross,left[0],left[2]);
      partition(false,cross,right[0],right[2]);
    } else {
      dining = leftCommon ? left : right;
      sleeping = leftCommon ? right : left;
      lounge = dining;
      if (count === 3) {
        lounge = [sleeping[0],1,sleeping[2],cross-1];
        for (let x=sleeping[0];x<=sleeping[2];x++) grid[cross][x] = '#';
        grid[cross][split] = '#';
        sleeping[1] = cross+1;
        partition(true,split,1,cross-1);
        partition(true,split,cross+1,h-2);
      } else partition(true,split,1,h-2);
    }
  }
  const rooms = [...new Set([dining,sleeping,lounge])];
  const entry = dining[0]+1 + pick(dining[2]-dining[0]-1);
  grid[h-1][entry] = '+';
  // Leave two steps of landing inside the front door.
  const blocked = new Set([(h-2)*w+entry,(h-3)*w+entry]);
  let solidCells = new Set();
  const doorWalks = new Map();
  const furniture = [];
  const directions = [[1,0],[-1,0],[0,1],[0,-1]];
  const solidSizes = {bed:[1,2],table:[2,1],couch:[2,1],fireplace:[2,1],
    'kitchen-dresser':[2,1],'blanket-chest':[2,1],bookcase:[1,1],
    chair:[1,1],fern:[1,1],flowers:[1,1],'coat-rack':[1,1]};
  function connected(recordDoorWalks=false) {
    const solid = new Set(), groups = [];
    for (const [name,x,y] of furniture) {
      if (!solidSizes[name]) continue;
      const [width,height] = solidSizes[name], cells = [];
      for (let v=0;v<height;v++) for (let u=0;u<width;u++) {
        const key = (Math.round(y)+v)*w+Math.floor(x)+u;
        cells.push(key);
        solid.add(key);
      }
      groups.push(cells);
    }
    const queue = [[entry,h-1,0]];
    const seen = new Set([entry+(h-1)*w]);
    for (let i=0;i<queue.length;i++) {
      const [x,y,steps] = queue[i];
      for (const [dx,dy] of directions) {
        const nx=x+dx, ny=y+dy, key=ny*w+nx;
        if (!['.','+'].includes(grid[ny]?.[nx]) || seen.has(key) || solid.has(key)) continue;
        seen.add(key);
        if (grid[ny][nx] === '+') {
          if (recordDoorWalks) doorWalks.set(key,steps+1);
          else if (steps+1 > (doorWalks.get(key) ?? Infinity)) return false;
        }
        queue.push([nx,ny,steps+1]);
      }
    }
    if (seen.size+solid.size !== grid.flat().filter(c => c !== '#').length ||
        !groups.every(cells=>cells.some(k=>directions.some(([dx,dy])=>seen.has(k+dy*w+dx))))) return false;
    solidCells = solid;
    return true;
  }
  function place(room,width,height,items,preference=()=>0, northWall=false) {
    const [left,top,right,bottom] = room;
    const candidates = [];
    for (let y=top;y+height-1<=bottom;y++) for (let x=left;x+width-1<=right;x++) {
      const edge = x===left || y===top || x+width-1===right || y+height-1===bottom;
      if (northWall && y !== 1) continue;
      const score = pick(20) + (edge ? 10 : 0) + preference(x,y);
      if (Number.isFinite(score)) candidates.push({x,y,score});
    }
    for (const {x,y} of candidates.sort((a,b)=>b.score-a.score)) {
      const cells = [];
      for (let dy=0;dy<height;dy++) for (let dx=0;dx<width;dx++) cells.push((y+dy)*w+x+dx);
      if (cells.some(k=>blocked.has(k) || directions.some(([dx,dy])=>
        grid[Math.floor(k/w)+dy]?.[k%w+dx] === '+'))) continue;
      for (const [name,dx,dy] of items) furniture.push([name,x+dx,y+dy]);
      if (connected()) {
        cells.forEach(k=>blocked.add(k));
        return true;
      }
      furniture.length -= items.length;
    }
    return false;
  }
  const distance = (x,y,tx,ty) => Math.abs(x-tx)+Math.abs(y-ty);
  const nearEntry = (x,y) => -10*distance(x,y,entry,h-1);
  if (requireFireplace || count > 1 || pick(2)) {
    place(lounge,2,1,[['wall-fireplace',0.25,-1]],
      x => -12*Math.abs(x+0.5-(lounge[0]+lounge[2])/2),true);
  }
  const width = w*32;
  const casements = [];
  const hearth = furniture.find(([name])=>name === 'wall-fireplace');
  for (let bay=1;bay<Math.round(width/34)-1;bay++) {
    // Reserve the entire swept width of the angled window and both hearth tiles.
    const left = Math.min(cottageBayEdge(width,4,bay),cottageBayEdge(width,19,bay));
    const right = Math.max(cottageBayEdge(width,4,bay+1),cottageBayEdge(width,19,bay+1));
    if (hearth) {
      const hearthLeft = Math.round(hearth[1]*32);
      if (left < hearthLeft+48+2 && right > hearthLeft-2) continue;
    }
    if (split && left < split*32+20 && right > split*32+12) continue;
    casements.push(bay);
  }
  // Prefer a north window in the dining room when it has an outside wall.
  const diningBays = casements.filter(bay => {
    const x = cottageBayEdge(width,16,bay)/32;
    return dining[1] === 1 && x >= dining[0] && x+1 <= dining[2]+1;
  });
  const available = diningBays.length ? diningBays : casements;
  const windowBay = available[pick(available.length)];
  const windowX = cottageBayEdge(width,16,windowBay)/32;
  const bedOnRight = pick(2);
  const bedroom = (x,y) => 8*distance(x,y,entry,h-1) - 28*(y-sleeping[1]);
  // The chest spans the foot of the bed. The runner stays clear along its side.
  const suite = [['bed',1,0],['runner',bedOnRight ? 0 : 2,0],
    ['blanket-chest',bedOnRight ? 1.06 : 0.06,2.12]];
  if (!place(sleeping,3,3,suite,bedroom) &&
      !place(sleeping,2,3,[['bed',bedOnRight,0],['runner',1-bedOnRight,0]],bedroom)) {
    place(sleeping,1,2,[['bed',0,0]],bedroom);
  }
  const bed = furniture.find(([name])=>name === 'bed');
  const kitchenWall = (x,y) => {
    const [left,top,right] = dining;
    if (y !== top && x !== left && x+1 !== right) return -Infinity;
    if (y === dining[3] || solidCells.has((y+1)*w+x)) return -Infinity;
    const localHearth = hearth && lounge === dining;
    const workX = localHearth ? hearth[1] : Math.max(left,Math.min(right-1,windowX));
    return (y === top ? 18 : 0) - 7*distance(x,y,workX,top);
  };
  place(dining,2,1,[['kitchen-dresser',0.03,0]],kitchenWall);
  const dresser = furniture.find(([name])=>name === 'kitchen-dresser');
  if (dresser) {
    // Preserve a place to stand at the worktop, including after plants go in.
    blocked.add((Math.round(dresser[2])+1)*w+Math.floor(dresser[1]));
  }
  const diningSpot = (x,y) => {
    if (!dresser) return -8*distance(x,y,windowX,dining[1]+1);
    // In a shared parlor, give the dining table its own end of the room.
    const offset = count === 2 ? 4 : 2;
    return -16*Math.abs(y-dresser[2]-offset) - 9*Math.abs(x-dresser[1]);
  };
  const chairs = count > 1 ? [['chair',0.12,0],['chair',1.12,0]] : [['chair',0.63,0]];
  const table = [...chairs,['table',0.05,0.77]];
  if (!frontHall || !place(dining,3,2,[['rug',0,0],
    ...table.map(([name,x,y])=>[name,x+0.5,y])],diningSpot)) {
    place(dining,2,2,table,diningSpot);
  }
  if (count > 1) {
    // Put the couch alongside the hearth, with the rug in front of the seat.
    const fireside = (x,y) => {
      const beside = hearth ? Math.abs(Math.abs(x+1-hearth[1])-2.5) : 0;
      return -22*(y-lounge[1]) - 12*beside;
    };
    if (!place(lounge,3,3,[['rug',0,0.88],['couch',0.52,0.06]],fireside) &&
        !place(lounge,3,2,[['rug',0,0],['couch',0.52,0.06]],fireside)) {
      place(lounge,2,1,[['couch',0.06,0]],fireside);
    }
  }
  const entryWall = (x,y) => {
    if (x !== dining[0] && x !== dining[2] && y+1 !== dining[3]) return -Infinity;
    return nearEntry(x,y+1);
  };
  place(dining,1,2,[['coat-rack',0.16,0.48]],entryWall);
  if (count > 1 && bed) {
    // Put the shelf against a side wall, with the chair pulled out onto the rug.
    const [left,,right] = sleeping;
    const west = bed[1] > (left+right)/2;
    let furnished = false;
    for (const onWest of [west,!west]) {
      const shelfX = onWest ? left : right-2;
      const readingSpot = (x,y) => x === shelfX ? 5*distance(x,y,bed[1],bed[2]) : -Infinity;
      if (place(sleeping,3,2,[['rug',0,0],['bookcase',onWest ? 0.03 : 2.07,0],
        ['chair',onWest ? 1.55 : 0.55,0.85]],readingSpot)) {
        furnished = true;
        break;
      }
    }
    if (!furnished) {
      const readingWall = (x,y) => {
        if (y !== sleeping[1] && y !== sleeping[3] && x !== left) return -Infinity;
        return 5*distance(x,y,bed[1],bed[2]);
      };
      place(sleeping,2,1,[['bookcase',0.03,0],['chair',1.12,0]],readingWall);
    }
  }
  for (const room of rooms) {
    const [left,top,right,bottom] = room;
    const corner = (x,y) => -10*(Math.min(x-left,right-x)+Math.min(y-top,bottom-y));
    const flower = pick(2);
    place(room,flower ? 1 : 2,1,[[flower ? 'flowers' : 'fern',0.10,0.12]],corner);
  }
  for (const room of rooms) {
    const [left,top,right,bottom] = room;
    const area = (right-left+1)*(bottom-top+1);
    if (area < 35) continue;
    const occupied = [];
    let free = 0;
    for (let y=top;y<=bottom;y++) for (let x=left;x<=right;x++) {
      if (blocked.has(y*w+x)) occupied.push([x,y]);
      else free++;
    }
    if (free < area/2) continue;
    // Keep the shortest walk to each doorway while filling the remaining space.
    if (doorWalks.size === 0 && count > 1) connected(true);
    // Center the new group in an unused patch. Empty floor at a distant end
    // matters more than an empty tile between two already furnished groups.
    const openPatch = (x,y) => {
      let nearest = right-left+bottom-top;
      for (const [bx,by] of occupied) nearest = Math.min(nearest,distance(x+1,y+0.5,bx,by));
      return 24*nearest;
    };
    if (room === dining) {
      const seat = room === lounge ? ['chair',0.65,0.08] : ['couch',0.08,0.05];
      const seats = [seat,['bookcase',2.05,0.02]];
      if (!place(room,3,3,[['rug',0,0.85],...seats],openPatch)) {
        place(room,3,1,seats,openPatch);
      }
    } else {
      place(room,3,2,[['chair',0.65,0],['table',0.08,0.83],['flowers',2.18,0.32]],openPatch);
    }
    if (area >= 44) {
      // Soften the longest uncovered strip with a walkable runner.
      const runnerSpot = (x,y) => {
        let nearest = Infinity;
        for (const [,fx,fy] of furniture) {
          if (fx>=left && fx<right+1 && fy>=top && fy<bottom+1)
            nearest = Math.min(nearest,distance(x,y+1,fx,fy));
        }
        return 18*nearest;
      };
      place(room,1,3,[['runner',0,0]],runnerSpot);
    }
  }
  return {rows:grid.map(row=>row.join('')),furniture,count,windowBay,solidCells};
}
