// Position callouts in screen space. The anchor dots always remain at the true
// projections. Try other quadrants when labels would obscure dots or each other.
export function placeLabels(points, sizes, width, height, flat = false) {
  const visible = ({x,y}) => x >= 0 && x <= width && y >= 0 && y <= height;
  const placed = [];
  const compact = Math.min(height,width) < 330;
  const offset = Math.min(height * .21, compact ? 40 : 78);
  const clamp = (a,b,t) => Math.max(a,Math.min(b,t));
  function cost(box, rank) {
    const {left:x,top:y,w,h} = box;
    let score = rank;
    for (const dot of points) {
      if (dot.x > x-12 && dot.x < x+w+12 && dot.y > y-12 && dot.y < y+h+12) score += 120;
    }
    for (const b of placed) {
      if (b && x < b.left+b.w+5 && x+w+5 > b.left && y < b.top+b.h+5 && y+h+5 > b.top) score += 240;
    }
    return score;
  }
  for (let k = 0; k < points.length; k++) {
    const { x, y } = points[k];
    if (!visible(points[k])) { placed.push(null); continue; }
    const {w,h} = sizes[k];
    const other = points[k === 0 ? 1 : 0];
    const side = x < other.x ? -1 : 1;
    const vertical = flat ? (k === 0 ? -1 : 1) : (y <= other.y ? -1 : 1);
    const offsets = flat ? [[0,1],[0,-1],[.9,1],[-.9,1],[.9,-1],[-.9,-1]]
      : [[1,1],[1,-1],[-1,1],[-1,-1],[0,1],[0,-1],[1,0],[-1,0]];
    let picked, best = Infinity;
    for (const [rank,[dx,dy]] of offsets.entries()) {
      const rawX = x + side*dx*(w/2 + offset*.67) - w/2;
      const rawY = y + vertical*dy*(h/2 + offset*.82) - h/2;
      const left = clamp(3,width-w-3,rawX), top = clamp(3,height-h-3,rawY);
      const endX = clamp(left+h*.5,left+w-h*.5,x);
      const endY = top+h/2;
      const box = {left,top,endX,endY,w,h};
      const score = cost(box,rank) + Math.abs(top-rawY)*.11 + Math.abs(left-rawX)*.04;
      if(score < best) { best=score; picked=box; }
    }
    placed.push(picked);
  }
  return placed;
}
