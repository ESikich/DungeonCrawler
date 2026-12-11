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
  const w = (count === 1 ? 8 : 12) + pick(2);
  const h = (count === 3 ? 11 : 7) + pick(2);
  const grid = Array.from({length:h}, (_,y) => Array.from({length:w}, (_,x) =>
    x === 0 || x === w-1 || y === 0 || y === h-1 ? '#' : '.'));
  const split = count > 1 ? 5 + pick(w-10) : 0;
  const rooms = [];
  if (split) {
    for (let y=1;y<h-1;y++) grid[y][split] = '#';
    const cross = count === 3 ? 5 : 0;
    // Two clear floor tiles between wall ends, with a post at either end.
    const openingY = 2 + pick((cross || h-1)-4);
    grid[openingY][split] = grid[openingY+1][split] = '+';
    rooms.push([1,1,split-1,h-2]);
    if (cross) {
      for (let x=split+1;x<w-1;x++) grid[cross][x] = '#';
      const openingX = split+2+pick(w-split-5);
      grid[cross][openingX] = grid[cross][openingX+1] = '+';
      rooms.push([split+1,1,w-2,cross-1],[split+1,cross+1,w-2,h-2]);
    } else rooms.push([split+1,1,w-2,h-2]);
  } else rooms.push([1,1,w-2,h-2]);
  const entry = 1 + pick(split ? split-1 : w-2);
  grid[h-1][entry] = '+';
  const blocked = new Set();
  let solidCells = new Set();
  const furniture = [];
  const directions = [[1,0],[-1,0],[0,1],[0,-1]];
  const solidSizes = {bed:[1,2],table:[2,1],couch:[2,1],fireplace:[2,1],
    chair:[1,1],fern:[1,1],flowers:[1,1],'coat-rack':[1,1]};
  function connected() {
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
    const queue = [[entry,h-1]];
    const seen = new Set([entry+(h-1)*w]);
    for (let i=0;i<queue.length;i++) {
      const [x,y] = queue[i];
      for (const [dx,dy] of directions) {
        const nx=x+dx, ny=y+dy, key=ny*w+nx;
        if (!['.','+'].includes(grid[ny]?.[nx]) || seen.has(key) || solid.has(key)) continue;
        seen.add(key);
        queue.push([nx,ny]);
      }
    }
    if (seen.size+solid.size !== grid.flat().filter(c => c !== '#').length ||
        !groups.every(cells=>cells.some(k=>directions.some(([dx,dy])=>seen.has(k+dy*w+dx))))) return false;
    solidCells = solid;
    return true;
  }
  function place(room,width,height,items,anchor='edge') {
    const [left,top,right,bottom] = room;
    const candidates = [];
    for (let y=top;y+height-1<=bottom;y++) for (let x=left;x+width-1<=right;x++) {
      const edge = x===left || y===top || x+width-1===right || y+height-1===bottom;
      if (anchor === 'hearth' && (y !== 1 || grid[y-1].slice(x,x+width).some(tile=>tile !== '#'))) continue;
      const score = pick(100) + (edge ? 150 : 0) -
        (anchor === 'entry' ? 85*(Math.abs(x-entry)+h-1-y) : 0);
      candidates.push({x,y,score});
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
  const dining = rooms[0], sleeping = rooms.at(-1);
  const lounge = rooms.length > 1 ? rooms[1] : dining;
  const placeHearth = () => place(lounge,2,1,[['wall-fireplace',0.25,-1]],'hearth');
  if (requireFireplace) placeHearth();
  place(dining,2,2,[['chair',0.63,0.02],['table',0.05,0.77]]);
  // Reserve the bedside runner along with the bed so later props leave it clear.
  if (!place(sleeping,2,3,[['runner',1,0],['bed',0,0.12]])) {
    place(sleeping,1,2,[['bed',0,0]]);
  }
  if (!requireFireplace && (rooms.length > 1 || pick(2))) placeHearth();
  if (rooms.length > 1) {
    const seating = [['rug',0,0.35],['couch',0.55,0]];
    if (!place(lounge,3,3,seating)) place(dining,3,3,seating);
  }
  place(dining,1,2,[['coat-rack',0.16,0.48]],'entry');
  for (const room of rooms) {
    const flower = pick(2);
    place(room,flower ? 1 : 2,1,[[flower ? 'flowers' : 'fern',0.10,0.12]]);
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
  const windowBay = casements[pick(casements.length)];
  return {rows:grid.map(row=>row.join('')),furniture,count,windowBay,solidCells};
}
