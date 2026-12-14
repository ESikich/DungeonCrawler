const CottageArt = (() => {
const assetRoot = new URL("../../assets/sprites/house-interior/", document.currentScript.src).href;
const names = ['floor','straight','corner','tee','cross','end','doorway',
  'rug','runner','window','fireplace','chair','couch','bed','table','fern','flowers','coat-rack'];
names.push('kitchen-dresser','blanket-chest','bookcase','chest-quilt');
names.push('casement','door','wall-fireplace','wall-fireplace-flames','fireplace-flames','wall-fireplace-cold','fireplace-cold');
const sprites = {};
const ready = Promise.all(names.map(async name => {
  const image = new Image();
  image.src = assetRoot + name + '.png';
  await image.decode();
  sprites[name] = image;
}));
// N, E, S, W occupy successive bits. Rotate each canonical tile clockwise.
const variants = new Map();
for (const [name, base] of Object.entries({end:8,straight:10,corner:3,tee:11,cross:15})) {
  let mask = base;
  for (let turn = 0; turn < 4; turn++) {
    if (!variants.has(mask)) variants.set(mask, [name, turn]);
    mask = ((mask << 1) & 15) | (mask >> 3);
  }
}
// Wall coordinates run clockwise from the northwest corner.
function cottageWindows(rows,northBay) {
  const width=rows[0].length*32, height=rows.length*32;
  return [[0,0,1,0],[width,0,0,1],[width,height,-1,0],[0,height,0,-1]].map(([x,y,tx,ty],side) => {
    const length = side%2 ? height : width;
    const nx = -ty, ny = tx;
    let bay = northBay;
    if (side || !Number.isInteger(bay)) {
      let best = -Infinity;
      for (let i=1;i<Math.round(length/34)-1;i++) {
        const left = cottageBayEdge(length,16,i), right = cottageBayEdge(length,16,i+1);
        const center = (left+right)/2;
        // Check the whole span against the entrance and wall junctions one tile inland.
        let clear = true;
        for (let u=left-3;u<=right+3;u++) {
          for (const depth of [16,40]) {
            const cell = rows[Math.floor((y+ty*u+ny*depth)/32)]?.[Math.floor((x+tx*u+nx*depth)/32)];
            if (depth===16 ? cell==='+' : cell==='#') clear=false;
          }
        }
        const score = -Math.abs(center-length/2);
        if (clear && score>best) { best=score; bay=i; }
      }
    }
    const left = cottageBayEdge(length,16,bay)+2, right = cottageBayEdge(length,16,bay+1);
    const center = (left+right)/2;
    return {bay,tx,ty,nx,ny,x:x+tx*center+nx*21,y:y+ty*center+ny*21,half:(right-left)/2-2};
  });
}
// Each side is drawn as a north wall, then rotated around the outer corner.
// Successively shorter courses make adjacent faces meet on a pixel diagonal.
function drawCottageWalls(ctx, rows, windows, furniture, fire) {
  const {width, height} = ctx.canvas;
  const doorX = rows.at(-1).indexOf('+') * 32;
  const faces = [
    [0, 0, width, '#b99a77', '#806454'],
    [width, 0, height, '#9e7f64', '#634c42'],
    [width, height, width, '#806454', '#634c42'],
    [0, height, height, '#9e7f64', '#806454']
  ];
  const depth = 21;
  const hearth = furniture.find(([name]) => name === 'wall-fireplace');
  faces.forEach(([x, y, length, light, dark], side) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(side * Math.PI / 2);
    ctx.imageSmoothingEnabled = false;
    for (let d = 2; d < depth; d++) {
      ctx.fillStyle = d === 2 || d === 7 || d === 17 || d === 20 ? '#483936'
        : d <= 5 ? '#cfba91' : d <= 8 || d >= 16 ? dark : light;
      ctx.fillRect(d, d, length - 2*d, 1);
      // The vertical timbers fan inward with the corners.
      const bays = Math.round(length / 34);
      const bayEdge = bay => cottageBayEdge(length,d,bay);
      for (let i = 0; i <= bays; i++) {
        const post = bayEdge(i);
        ctx.fillStyle = dark;
        ctx.fillRect(post, d, 2, 1);
        if (d > 8 && d < 17) {
          ctx.fillStyle = '#634c42';
          ctx.fillRect(post, d, 1, 1);
        }
      }
      // Fit each strip of glass and frame between the same converging posts.
      if (d >= 4 && d < 20) {
        const pane = sprites.casement;
        const windowBay = windows[side].bay;
        const left = bayEdge(windowBay) + 2;
        const right = bayEdge(windowBay+1);
        const sourceY = Math.floor((d-4+0.5) * pane.height / 16);
        ctx.drawImage(pane,0,sourceY,pane.width,1,left,d,right-left,1);
      }
      if (side === 2) {
        const door = sprites.door;
        const left = d + Math.round((length - 2*d) * (length-doorX-32) / length);
        const right = d + Math.round((length - 2*d) * (length-doorX) / length);
        const sourceY = Math.floor((d-2+0.5) * door.height / (depth-2));
        ctx.drawImage(door,0,sourceY,door.width,1,left,d,right-left,1);
      }
    }
    ctx.restore();
  });
  if (hearth) {
    const face = sprites[fire ? 'wall-fireplace' : 'wall-fireplace-cold'];
    const top = 3;
    const left = Math.round(hearth[1]*32);
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = 'rgba(38,26,25,0.45)';
    ctx.beginPath();
    ctx.ellipse(left+face.width/2,top+face.height-1,face.width/2-2,3,0,0,Math.PI*2);
    ctx.fill();
    ctx.drawImage(face,left,top);
    ctx.restore();
  }
}
function drawTableLamp(ctx, x, y, pulse, lit = true) {
  ctx.fillStyle = '#594234';
  ctx.fillRect(x-3,y+3,7,2);
  ctx.fillStyle = '#bf9360';
  ctx.fillRect(x-2,y+1,5,2);
  if (!lit) {
    ctx.fillStyle = '#4d3b38';
    ctx.fillRect(x,y-1,1,2);
    return;
  }
  ctx.fillStyle = '#ffc575';
  ctx.fillRect(x-1,y-3,3,4);
  ctx.fillStyle = '#fff0bd';
  const wick = Math.round(pulse);
  ctx.fillRect(x+wick,y-4-Math.max(0,wick),1,3);
  ctx.fillRect(x,y-2,1,3);
}

// Ground footprint radii and object height in scene pixels.
const footprints = {
  bed:[14,23,10], couch:[28,10,16], chair:[9,8,14], table:[28,10,16],
  'kitchen-dresser':[29,12,19], 'blanket-chest':[28,10,10], bookcase:[12,10,17],
  'coat-rack':[5,4,30], fern:[10,5,15], flowers:[6,4,10], fireplace:[23,12,22]
};
// Spread reflected window light across an eight-pixel grid when the room lighting changes.
function floorBounce(rows, partitions, masks, color, target) {
  if (!masks.length) return null;
  const step = 8, w = rows[0].length*4, h = rows.length*4;
  let field = new Float32Array(w*h);
  const closedX = new Uint8Array(w*h), closedY = new Uint8Array(w*h);
  for (const {vertical,fixed,start,end} of partitions) {
    for (let k=start/step;k<end/step;k++) {
      if (vertical) closedX[k*w+fixed/step] = 1;
      else closedY[fixed/step*w+k] = 1;
    }
  }
  // Seed only the floor inside the outer walls, using the visible, occluded pane masks.
  for (let y=3;y<h-3;y++) for (let x=3;x<w-3;x++) {
    let energy = 0;
    for (let v=1;v<step;v+=2) for (let u=1;u<step;u+=2) {
      const alpha = 4*((y*step+v)*target.canvas.width+x*step+u)+3;
      for (const mask of masks) energy += mask.data[alpha];
    }
    field[y*w+x] = Math.min(1,energy/(16*255));
  }
  let next = new Float32Array(w*h);
  for (let pass=0;pass<9;pass++) {
    for (let y=1;y<h-1;y++) for (let x=1;x<w-1;x++) {
      const i=y*w+x;
      const horizontal = Math.max(closedX[i] ? 0 : field[i-1],closedX[i+1] ? 0 : field[i+1]);
      const vertical = Math.max(closedY[i] ? 0 : field[i-w],closedY[i+w] ? 0 : field[i+w]);
      next[i] = Math.max(field[i],0.78*Math.max(horizontal,vertical)+0.08*Math.min(horizontal,vertical));
    }
    [field,next] = [next,field];
  }
  const surface = document.createElement('canvas');
  surface.width=w;
  surface.height=h;
  const brush=surface.getContext('2d'), tint=brush.createImageData(w,h);
  for (let i=0;i<field.length;i++) {
    for (let c=0;c<3;c++) tint.data[4*i+c]=field[i]*color[c];
    tint.data[4*i+3]=255;
  }
  brush.putImageData(tint,0,0);
  target.save();
  target.globalCompositeOperation='lighter';
  target.imageSmoothingEnabled=true;
  target.drawImage(surface,0,0,w*step,h*step);
  target.restore();
  return (x,y) => field[Math.floor(y/step)*w+Math.floor(x/step)];
}
// A static mask for lightning entering the casements. Sample in room coordinates
// so interior partitions stop the flash while door openings let it through.
function windowFlash(width,height,windows,partitions) {
  const step = 4, mask = document.createElement('canvas');
  mask.width = width/step;
  mask.height = height/step;
  const ctx = mask.getContext('2d'), pixels = ctx.createImageData(mask.width,mask.height);
  for (let y=step/2;y<height;y+=step) for (let x=step/2;x<width;x+=step) {
    let power = 0;
    for (const w of windows) {
      const dx=x-w.x, dy=y-w.y, depth=dx*w.nx+dy*w.ny, across=Math.abs(dx*w.tx+dy*w.ty);
      if (depth < -15 || depth > 104 || across > w.half+Math.max(0,depth)*0.42) continue;
      if (partitions.some(({vertical,fixed,start,end})=>{
        const t=(fixed-(vertical?w.x:w.y))/(vertical?dx:dy);
        const crossing=vertical?w.y+t*dy:w.x+t*dx;
        return t>0 && t<1 && crossing>=start && crossing<=end;
      })) continue;
      const spread = w.half+Math.max(0,depth)*0.42;
      power = Math.max(power, (1-Math.max(0,depth)/104)**2*Math.min(1,(spread-across)/5));
    }
    const i=4*(Math.floor(y/step)*mask.width+Math.floor(x/step));
    pixels.data.set([205,215,255,Math.round(200*power)],i);
  }
  ctx.putImageData(pixels,0,0);
  return mask;
}
function* interiorLighting(rows, lights, furniture, night, daylightColor, darkness, sunlight, cloudCover, cache) {
  const layer = document.createElement('canvas');
  layer.width = rows[0].length * 32;
  layer.height = rows.length * 32;
  const ctx = layer.getContext('2d');
  const pixels = ctx.createImageData(layer.width,layer.height);
  const shadowLayer = document.createElement('canvas');
  shadowLayer.width = layer.width;
  shadowLayer.height = layer.height;
  const shadowCtx = shadowLayer.getContext('2d');
  const shadows = shadowCtx.createImageData(layer.width,layer.height);
  const receiverShadows = shadowCtx.createImageData(layer.width,layer.height);
  const objects = furniture.filter(([name]) => footprints[name]).map(([name,x,y]) => {
    const [rx,ry,height] = footprints[name];
    const sprite = sprites[name];
    return {x:x*32+sprite.width/2,y:y*32+sprite.height-ry-1,rx,ry,height,
      left:Math.round(x*32),top:Math.round(y*32),width:sprite.width,spriteHeight:sprite.height};
  });
  const nightShade = darkness > 0 ? ctx.createImageData(layer.width,layer.height) : null;
  const ambient = [38,48,74].map((value,i)=>
    value+([81,83,90][i]-value)*daylightColor[i]-[9,7,3][i]*cloudCover*(1-darkness));
  const amber = [174,148,122];
  const glowMasks = lights.map(() => ctx.createImageData(layer.width,layer.height));
  // A partition occupies the centerline between wall posts. Door tiles
  // terminate the run at the jamb, leaving a gap for light to pass through.
  const partitions = [];
  rows.forEach((line,row) => [...line].forEach((cell,col) => {
    if (cell === '.') return;
    for (const vertical of [false,true]) {
      if (vertical ? col === 0 || col === line.length-1 : row === 0 || row === rows.length-1) continue;
      const next = vertical ? rows[row+1]?.[col] : line[col+1];
      if (next !== '#' && next !== '+') continue;
      const fixed = ((vertical ? col : row)+0.5)*32;
      const span = ((vertical ? row : col)+0.5)*32;
      if (cell === '+' && next === '+') continue;
      partitions.push({vertical,fixed,start:span+(cell === '+' ? 16 : 0),
        end:span+32-(next === '+' ? 16 : 0)});
    }
  }));
  if (cache.windows.length && !cache.flash) cache.flash = windowFlash(layer.width,layer.height,cache.windows,partitions);
  const projections = lights.map(light => {
    if (light.diffuse) return [];
    const result = [];
    for (const obj of objects) {
      const vx = obj.x-light.x, vy = obj.y-light.y;
      const length = Math.hypot(vx,vy);
      if (!length || length > light.radius) continue;
      const reach = Math.min(1,length/40)*obj.height*0.85;
      const sx = (light.daylight ? light.dirX*obj.height*light.length : vx/length*reach)/obj.rx;
      const sy = (light.daylight ? light.dirY*obj.height*light.length : vy/length*reach)/obj.ry;
      result.push({obj,sx,sy,squared:sx*sx+sy*sy});
    }
    return result;
  });
  for (let y = 0; y < layer.height; y++) {
    if (y%4 === 0) yield;
    for (let x = 0; x < layer.width; x++) {
      let exposure = 0;
      let daylight = 0;
      let cast = 0;
      let castOnFurniture = 0;
      // The last sprite in draw order is the visible receiver at overlaps.
      const receiver = objects.findLast(obj => x >= obj.left && x < obj.left+obj.width &&
        y >= obj.top && y < obj.top+obj.spriteHeight);
      for (const [index,light] of lights.entries()) {
        const dx = x-light.x, dy = y-light.y;
        const distance = light.daylight && !light.diffuse ? 0 : Math.sqrt(dx*dx+dy*dy);
        if (distance >= light.radius) continue;
        let rayX = dx, rayY = dy, strength;
        if (light.diffuse) {
          const depth = dx*light.nx+dy*light.ny;
          if (depth < -3) continue;
          const t = 1-distance/light.radius;
          strength = light.power*t*t*(3-2*t);
        } else if (light.daylight) {
          // Trace this floor pixel back to the window plane along the celestial ray.
          const travel = (dx*light.nx+dy*light.ny)/light.incidence;
          if (travel <= 0) continue;
          rayX = travel*light.dirX;
          rayY = travel*light.dirY;
          const u = (dx-rayX)*light.tx+(dy-rayY)*light.ty;
          const z = travel/light.length;
          // Four panes, separated by the vertical mullion and horizontal transom.
          const edge = Math.min(light.half-Math.abs(u),Math.abs(u)-1.3,z-8,30-z,Math.abs(z-19)-1.2);
          if (edge <= 0) continue;
          strength = light.power*Math.min(1,edge);
        } else {
          const t = 1-distance/light.radius;
          const emission = light.hearth ? 0.35+0.65*Math.min(1,Math.max(0,dy/18)) : 1;
          strength = emission*light.power*t*t*(3-2*t);
        }
        const blocked = partitions.some(({vertical,fixed,start,end}) => {
          const delta = vertical ? rayX : rayY;
          if (!delta) return false;
          const t = ((vertical ? x : y)-fixed)/delta;
          if (t <= 0 || t >= 1 || Math.abs(delta)*t <= 3) return false;
          const crossing = vertical ? y-t*rayY : x-t*rayX;
          return crossing >= start && crossing <= end;
        });
        if (blocked) continue;
        exposure += strength;
        if (light.daylight) daylight += strength;
        if (light.diffuse) {
          glowMasks[index].data[4*(y*layer.width+x)+3] = 255*strength;
          continue;
        }
        // Sweep each footprint away from this light. Taller objects cast longer shadows.
        let occlusion = 0;
        let otherOcclusion = 0;
        for (const {obj,sx,sy,squared} of projections[index]) {
          const ox = (x-obj.x)/obj.rx, oy = (y-obj.y)/obj.ry;
          const along = Math.max(0,Math.min(1,(ox*sx+oy*sy)/squared));
          const edge = 1-Math.hypot(ox-along*sx,oy-along*sy);
          const cover = Math.min(1,Math.max(0,edge*4))*(1-0.42*along);
          occlusion = Math.max(occlusion, cover);
          if (receiver && receiver !== obj) otherOcclusion = Math.max(otherOcclusion,cover);
        }
        cast += strength*occlusion;
        castOnFurniture += strength*otherOcclusion;
        const glow = glowMasks[index].data;
        const offset = 4*(y*layer.width+x);
        glow[offset] = 255;
        glow[offset+1] = 169;
        glow[offset+2] = 78;
        glow[offset+3] = Math.min(255,255*strength*(1-occlusion));
      }
      const i = 4*(y*layer.width+x);
      shadows.data[i+3] = 180*cast/Math.max(0.7,exposure);
      receiverShadows.data[i+3] = 164*castOnFurniture/Math.max(0.5,exposure);
      if (nightShade) {
        // Cool the wood and plaster in shadow, fading the tint under direct light.
        nightShade.data[i] = 82;
        nightShade.data[i+1] = 124;
        nightShade.data[i+2] = 187;
        nightShade.data[i+3] = 105*darkness*(1-Math.min(1,exposure));
      }
      const sunFraction = exposure ? daylight/exposure : 0;
      for (let c = 0; c < 3; c++) {
        pixels.data[i+c] = ambient[c]+(amber[c]+(sunlight[c]-amber[c])*sunFraction-ambient[c])*Math.min(1,exposure);
      }
      pixels.data[i+3] = 255;
    }
  }
  ctx.putImageData(pixels,0,0);
  const bounceColor = night ? [13,18,25] : sunlight.map((v,i)=>v*[0.15,0.13,0.11][i]);
  const bounce = floorBounce(rows,partitions,glowMasks.filter((_,i)=>lights[i].daylight && !lights[i].diffuse),bounceColor,ctx);
  shadowCtx.putImageData(shadows,0,0);
  for (const obj of objects) {
    shadowCtx.fillStyle = 'rgba(29,20,23,0.38)';
    shadowCtx.beginPath();
    shadowCtx.ellipse(obj.x,obj.y+2,obj.rx+1,obj.ry+1,0,0,Math.PI*2);
    shadowCtx.fill();
  }
  const glows = [];
  for (const [index,mask] of glowMasks.entries()) {
    if (lights[index].diffuse) { glows.push(null); continue; }
    yield;
    const surface = document.createElement('canvas');
    surface.width = layer.width;
    surface.height = layer.height;
    surface.getContext('2d').putImageData(mask,0,0);
    glows.push(surface);
  }
  const receiverLayer = document.createElement('canvas');
  receiverLayer.width = layer.width;
  receiverLayer.height = layer.height;
  receiverLayer.getContext('2d').putImageData(receiverShadows,0,0);
  let nightTint = null;
  if (nightShade) {
    nightTint = document.createElement('canvas');
    nightTint.width = layer.width;
    nightTint.height = layer.height;
    nightTint.getContext('2d').putImageData(nightShade,0,0);
  }
  return {light:layer,shadow:shadowLayer,receiverLayer,glows,glowMasks,bounce,nightTint};
}

function lightPulse(light, seconds) {
  if (light.daylight) return 0;
  const t = seconds + light.x*0.11 + light.y*0.07;
  if (light.strip) return 0.52*Math.sin(t*7.9)+0.31*Math.sin(t*14.3)+0.17*Math.sin(t*21.1);
  return 0.68*Math.sin(t*1.45)+0.23*Math.sin(t*2.9)+0.09*Math.sin(t*5.1);
}

function cottageShell(rows,furniture,perspective,windows,fire,width,height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const solid = (x,y) => ['#','+'].includes(rows[y]?.[x]);
  rows.forEach((row,y) => [...row].forEach((cell,x) => {
    // Clip the floor at the centerline of the exterior walls.
    ctx.save();
    ctx.beginPath();
    ctx.rect(16,16,canvas.width-32,canvas.height-32);
    ctx.clip();
    ctx.drawImage(sprites.floor,x*32,y*32);
    ctx.restore();
    if (cell === '.') return;
    if (cell === '+' && x > 0 && x < row.length-1 && y > 0 && y < rows.length-1) return;
    if (perspective) {
      const rimX = x === 0 || x === row.length-1;
      const rimY = y === 0 || y === rows.length-1;
      if (rimX || rimY) {
        if (rimX && !rimY && solid(x === 0 ? 1 : x-1,y)) {
          ctx.drawImage(sprites.straight,x*32+(x === 0 ? 16 : -16),y*32);
        } else if (rimY && !rimX && solid(x,y === 0 ? 1 : y-1)) {
          ctx.save();
          ctx.translate(x*32+16,y*32+(y === 0 ? 32 : 0));
          ctx.rotate(Math.PI/2);
          ctx.drawImage(sprites.straight,-16,-16);
          ctx.restore();
        }
        return;
      }
    }
    const mask = Number(solid(x,y-1)) + 2*solid(x+1,y) + 4*solid(x,y+1) + 8*solid(x-1,y);
    const [name, turn] = cell === '+' ? ['doorway',mask === 5 ? 1 : 0] : variants.get(mask);
    ctx.save();
    ctx.translate(x*32+16,y*32+16);
    ctx.rotate(turn*Math.PI/2);
    ctx.drawImage(sprites[name],-16,-16);
    ctx.restore();
  }));
  if (perspective) {
    drawCottageWalls(ctx,rows,windows,furniture,fire);
  }
  return canvas;
}
function cottageProps(furniture,perspective,fire,candle,width,height) {
  const props = document.createElement('canvas');
  props.width = width;
  props.height = height;
  const propCtx = props.getContext('2d');
  propCtx.imageSmoothingEnabled = false;
  propCtx.filter = 'saturate(1.30) contrast(1.12)';
  for (const [name,x,y] of furniture) {
    if (name === 'rug' || name === 'runner' || name === 'wall-fireplace') continue;
    const sprite = sprites[name === 'fireplace' && !fire ? 'fireplace-cold' : name];
    const height = name === 'window' && !perspective ? 10 : sprite.height;
    propCtx.drawImage(sprite,Math.round(x*32),Math.round(y*32),sprite.width,height);
    if (name === 'table' && !candle) drawTableLamp(propCtx,Math.round(x*32)+48,Math.round(y*32)+8,0,false);
  }
  propCtx.filter = 'none';
  return props;
}
function* prepareSteps(canvas,rows,furniture,perspective,windowBay,{night=true,fire=true,sky=null,daylight=night ? [0,0,0] : [1,1,1],candle=night,skyColor=[255,255,255],cloudCover=0,transmission=1}={},cache={}) {
  const darkness = 1-(0.2126*daylight[0]+0.7152*daylight[1]+0.0722*daylight[2]);
  canvas.width = rows[0].length * 32;
  canvas.height = rows.length * 32;
  const ctx = canvas.getContext('2d');
  const windows = cache.windows ??= perspective ? cottageWindows(rows,windowBay) : [];
  if (!cache.shell || cache.fire !== fire) {
    cache.shell = cottageShell(rows,furniture,perspective,windows,fire,canvas.width,canvas.height);
    cache.floor = null;
  }
  if (!cache.props || cache.fire !== fire || cache.candle !== candle) {
    cache.props = cottageProps(furniture,perspective,fire,candle,canvas.width,canvas.height);
  }
  cache.fire = fire;
  cache.candle = candle;
  const shell = cache.shell;
  const lights = [];
  const diffuseColor = [166,177,193];
  const sunlight = night ? [149,169,207] : skyColor.map((v,i)=>
    v*0.85*(1-cloudCover)+diffuseColor[i]*cloudCover*transmission);
  if (sky && sky.up && sky.strength>0) {
    for (const window of windows) {
      if (!night && cloudCover>0) {
        lights.push({...window,daylight:true,diffuse:true,radius:88,power:0.42*cloudCover*sky.strength*transmission});
      }
      const incidence = sky.dirX*window.nx+sky.dirY*window.ny;
      if (incidence<=0.015 || cloudCover===1) continue;
      lights.push({...window,...sky,incidence,daylight:true,radius:Infinity,
        power:Math.min(1,sky.strength)*(night ? 0.78 : 1)*Math.sqrt(incidence)*(1-cloudCover)});
    }
  }
  for (const [name,x,y] of furniture) {
    if (candle && name === 'table') {
      const lamp = {x:Math.round(x*32)+48,y:Math.round(y*32)+8,radius:92,power:1};
      lights.push(lamp);
    } else if (fire && name === 'wall-fireplace') {
      lights.push({x:Math.round(x*32)+sprites[name].width/2,y:26,radius:184,power:1.15,hearth:true,
        strip:sprites[name+'-flames'], flameX:Math.round(x*32)+14, flameY:14});
    } else if (fire && name === 'fireplace') {
      lights.push({x:Math.round(x*32)+26,y:Math.round(y*32)+30,radius:184,power:1.15,
        strip:sprites[name+'-flames'], flameX:Math.round(x*32)+16, flameY:Math.round(y*32)+14});
    }
  }
  const lighting = yield* interiorLighting(rows,lights,furniture,night,daylight,darkness,sunlight,cloudCover,cache);
  const flickers = lights.some(light => !light.daylight);
  const props = document.createElement('canvas');
  props.width = canvas.width;
  props.height = canvas.height;
  const propCtx = props.getContext('2d');
  const furnished = document.createElement('canvas');
  furnished.width = canvas.width;
  furnished.height = canvas.height;
  let lastPalette, lastTick;
  function paintBase(colors) {
    document.querySelectorAll('#rug-dye feComponentTransfer > *').forEach((channel,i) => {
      const values = colors.map(hex => parseInt(hex.slice(1+i*2,3+i*2),16)/255);
      channel.setAttribute('tableValues',values.join(' '));
    });
    if (!cache.floor || colors !== cache.palette) {
      const floor = document.createElement('canvas');
      floor.width = shell.width;
      floor.height = shell.height;
      const ground = floor.getContext('2d');
      const grade = 'saturate(1.30) contrast(1.12)';
      ground.filter = grade;
      ground.drawImage(shell,0,0);
      ground.filter = 'url(#rug-dye) '+grade;
      for (const [name,x,y] of furniture) {
        if (name === 'rug' || name === 'runner') ground.drawImage(sprites[name],Math.round(x*32),Math.round(y*32));
      }
      cache.floor = floor;
      cache.palette = colors;
    }
    propCtx.clearRect(0,0,props.width,props.height);
    propCtx.drawImage(cache.props,0,0);
    propCtx.save();
    propCtx.filter = 'url(#rug-dye) saturate(1.30) contrast(1.12)';
    for (const [name,x,y] of furniture) {
      if (name === 'blanket-chest') propCtx.drawImage(sprites['chest-quilt'],Math.round(x*32),Math.round(y*32));
    }
    propCtx.filter = 'none';
    propCtx.globalCompositeOperation = 'source-atop';
    propCtx.drawImage(lighting.receiverLayer,0,0);
    propCtx.restore();
    ctx.clearRect(0,0,shell.width,shell.height);
    ctx.drawImage(cache.floor,0,0);
    ctx.drawImage(lighting.shadow,0,0);
    ctx.drawImage(props,0,0);
    ctx.save();
    // Use the surface color to set contrast, so ink lines stay dark near a flame.
    ctx.globalCompositeOperation = 'overlay';
    ctx.drawImage(lighting.light,0,0);
    if (lighting.nightTint) {
      ctx.globalCompositeOperation = 'multiply';
      ctx.drawImage(lighting.nightTint,0,0);
    }
    ctx.globalCompositeOperation = 'destination-in';
    ctx.drawImage(shell,0,0);
    ctx.restore();
    const baseCtx = furnished.getContext('2d');
    baseCtx.clearRect(0,0,canvas.width,canvas.height);
    baseCtx.drawImage(canvas,0,0);
  }
  function paint(colors, seconds) {
    const tick = flickers ? Math.floor(seconds*12) : 0;
    if (colors !== lastPalette) {
      paintBase(colors);
      lastPalette = colors;
    } else if (tick === lastTick) return;
    lastTick = tick;
    ctx.clearRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(furnished,0,0);
    ctx.save();
    for (const [index,light] of lights.entries()) {
      if (light.daylight) continue;
      const time = tick/12 + light.x*0.11 + light.y*0.07;
      const pulse = lightPulse(light,tick/12);
      if (light.strip) {
        const frameWidth = light.strip.width/8;
        const frame = (tick+Math.floor(time*1.7))%8;
        ctx.drawImage(light.strip,frame*frameWidth,0,frameWidth,light.strip.height,
          light.flameX,light.flameY,frameWidth,light.strip.height);
      } else {
        drawTableLamp(ctx,light.x,light.y,pulse);
      }
      ctx.save();
      ctx.globalCompositeOperation = 'soft-light';
      ctx.globalAlpha = (light.strip ? 0.18 : 0.11)*(1+pulse);
      ctx.drawImage(lighting.glows[index],0,0);
      ctx.restore();
    }
    ctx.globalCompositeOperation = 'destination-in';
    ctx.drawImage(shell,0,0);
    ctx.restore();
  }
  // Use the same wall- and furniture-occluded light fields for a walking actor.
  // A small reusable canvas limits the moving shadow pass to the player's vicinity.
  const patch = document.createElement('canvas');
  patch.width = patch.height = 96;
  const brush = patch.getContext('2d');
  const actor = document.createElement('canvas');
  actor.width = actor.height = 32;
  const actorCtx = actor.getContext('2d');
  function drawPlayer(target,x,y,origin,seconds,drawSprite) {
    const left = Math.round(x)-48, top = Math.round(y)-48;
    const sampleX = Math.max(0,Math.min(canvas.width-1,Math.round(x)));
    const sampleY = Math.max(0,Math.min(canvas.height-1,Math.round(y)));
    const pixel = 4*(sampleY*canvas.width+sampleX)+3;
    const amounts = lights.map((light,i) => lighting.glowMasks[i].data[pixel]/255 *
      (1+lightPulse(light,seconds)*(light.strip ? 0.16 : 0.06)));
    const total = amounts.reduce((a,b)=>a+b,0);
    for (const [i,light] of lights.entries()) {
      if (light.diffuse || amounts[i] < 0.02) continue;
      const dx = light.daylight ? light.dirX : x-light.x, dy = light.daylight ? light.dirY : y-light.y;
      const distance = Math.hypot(dx,dy);
      const length = light.daylight ? Math.min(50,22*light.length) : Math.min(28,6+distance*0.16);
      brush.clearRect(0,0,96,96);
      brush.save();
      brush.translate(48+dx/(distance||1)*length/2,48+dy/(distance||1)*length/2);
      brush.rotate(Math.atan2(dy,dx));
      brush.scale(length/2+7,6);
      const penumbra = brush.createRadialGradient(-0.25,0,0,0,0,1);
      penumbra.addColorStop(0,'#211b24');
      penumbra.addColorStop(0.60,'rgba(33,27,36,0.85)');
      penumbra.addColorStop(1,'rgba(33,27,36,0)');
      brush.fillStyle = penumbra;
      brush.fillRect(-1,-1,2,2);
      brush.restore();
      brush.globalCompositeOperation = 'destination-in';
      brush.drawImage(lighting.glows[i],-left,-top);
      brush.globalCompositeOperation = 'source-over';
      target.save();
      target.globalAlpha = Math.min(0.82,0.78*amounts[i]/Math.max(0.12,total));
      target.drawImage(patch,origin.x+left,origin.y+top);
      target.restore();
    }
    const spriteX = Math.round(x)-16, spriteY = Math.round(y)-28;
    actorCtx.clearRect(0,0,32,32);
    actorCtx.save();
    const reflected = lighting.bounce ? lighting.bounce(sampleX,sampleY) : 0;
    const shade = darkness*Math.max(0,1-total-0.12*reflected);
    actorCtx.filter = 'brightness('+Math.min(1.18,0.66-0.13*shade+0.58*total+0.12*reflected)+')';
    const drawn = drawSprite(actorCtx);
    actorCtx.filter = 'none';
    actorCtx.globalCompositeOperation = 'source-atop';
    if (shade > 0) {
      actorCtx.fillStyle = 'rgb(37,48,75)';
      actorCtx.globalAlpha = 0.16*shade;
      actorCtx.fillRect(0,0,32,32);
    }
    actorCtx.globalAlpha = 0.70;
    actorCtx.drawImage(lighting.shadow,-spriteX,-spriteY);
    actorCtx.restore();
    target.drawImage(actor,origin.x+spriteX,origin.y+spriteY);
    return drawn;
  }
  return {paint,drawPlayer};
}
function prepare(...args) {
  const steps = prepareSteps(...args);
  let result;
  do { result = steps.next(); } while (!result.done);
  return result.value;
}
return {ready,prepare,prepareSteps};
})();
