function pointDistanceToSegment(point,start,end){const dx=end[0]-start[0],dy=end[1]-start[1],denom=dx*dx+dy*dy;if(!denom)return Math.hypot(point[0]-start[0],point[1]-start[1]);const t=Math.max(0,Math.min(1,((point[0]-start[0])*dx+(point[1]-start[1])*dy)/denom));return Math.hypot(point[0]-(start[0]+t*dx),point[1]-(start[1]+t*dy));}
function polylineDistance(point,line){let closest=Infinity;for(let i=1;i<line.length;i++)closest=Math.min(closest,pointDistanceToSegment(point,line[i-1],line[i]));return closest;}
function pathLength(points){let length=0;for(let i=1;i<points.length;i++)length+=Math.hypot(points[i][0]-points[i-1][0],points[i][1]-points[i-1][1]);return length;}

export function validateStrokeTraces(traces,medians){
  if(!Array.isArray(traces)||traces.length!==medians.length)return false;
  const scale=280/1024,yOrigin=320-(20+124*scale),convert=points=>points.map(([x,y])=>[(x-20)/scale,(yOrigin-y)/scale]);
  return traces.every((raw,index)=>{
    if(!Array.isArray(raw)||raw.length<2||raw.length>256||raw.some(p=>!Array.isArray(p)||p.length!==2||p.some(n=>!Number.isFinite(n)||n<0||n>320)))return false;
    const actual=convert(raw),expected=medians[index];if(!Array.isArray(expected)||expected.length<2)return false;
    const expectedLength=pathLength(expected),actualLength=pathLength(actual);if(expectedLength<1||actualLength<expectedLength*.4||actualLength>expectedLength*2.5)return false;
    const startDistance=Math.hypot(actual[0][0]-expected[0][0],actual[0][1]-expected[0][1]);
    const endDistance=Math.hypot(actual.at(-1)[0]-expected.at(-1)[0],actual.at(-1)[1]-expected.at(-1)[1]);
    if(startDistance>180||endDistance>180)return false;
    const a=actual.reduce((sum,p)=>sum+polylineDistance(p,expected),0)/actual.length;
    const e=expected.reduce((sum,p)=>sum+polylineDistance(p,actual),0)/expected.length;
    return(a+e)/2<=150;
  });
}
