// Small QR Model 2 encoder: version 5-L, byte mode, suitable for SOY-INT
// certificate verification URLs. It intentionally rejects longer payloads.
const VERSION=5,SIZE=VERSION*4+17,DATA_CODEWORDS=108,ECC_CODEWORDS=26;
const gfMultiply=(x,y)=>{let z=0;for(let i=7;i>=0;i--){z=(z<<1)^((z>>>7)*0x11d);z^=((y>>>i)&1)*x;}return z;};
function generator(degree){let poly=[1];for(let i=0;i<degree;i++){const next=Array(poly.length+1).fill(0);for(let j=0;j<poly.length;j++){next[j]^=poly[j];next[j+1]^=gfMultiply(poly[j],exp(i));}poly=next;}return poly;}
const EXP=(()=>{const out=Array(512);let value=1;for(let i=0;i<255;i++){out[i]=value;value<<=1;if(value&0x100)value^=0x11d;}for(let i=255;i<512;i++)out[i]=out[i-255];return out;})();
function exp(index){return EXP[index%255];}
function remainder(data,degree){const poly=generator(degree),work=[...data,...Array(degree).fill(0)];for(let i=0;i<data.length;i++){const lead=work[i];if(lead)for(let j=0;j<poly.length;j++)work[i+j]^=gfMultiply(poly[j],lead);}return work.slice(data.length);}
function dataCodewords(text){const bytes=new TextEncoder().encode(String(text));if(bytes.length>106)throw new RangeError('certificate_qr_payload_too_long');const bits=[];const append=(value,length)=>{for(let i=length-1;i>=0;i--)bits.push((value>>>i)&1);};append(4,4);append(bytes.length,8);for(const byte of bytes)append(byte,8);for(let i=0;i<Math.min(4,DATA_CODEWORDS*8-bits.length);i++)bits.push(0);while(bits.length%8)bits.push(0);const output=[];for(let i=0;i<bits.length;i+=8){let byte=0;for(let j=0;j<8;j++)byte=(byte<<1)|bits[i+j];output.push(byte);}for(let pad=0;output.length<DATA_CODEWORDS;pad++)output.push(pad%2?0x11:0xec);return output;}
function formatBits(mask){const data=(1<<3)|mask;let rem=data<<10;for(let bit=14;bit>=10;bit--)if((rem>>>bit)&1)rem^=0x537<<(bit-10);return ((data<<10)|rem)^0x5412;}
function maskBit(mask,x,y){switch(mask){case 0:return(x+y)%2===0;case 1:return y%2===0;case 2:return x%3===0;case 3:return(x+y)%3===0;case 4:return(Math.floor(y/2)+Math.floor(x/3))%2===0;case 5:return(x*y)%2+(x*y)%3===0;case 6:return((x*y)%2+(x*y)%3)%2===0;default:return((x+y)%2+(x*y)%3)%2===0;}}
function buildMatrix(words,mask){const m=Array.from({length:SIZE},()=>Array(SIZE).fill(null)),fn=Array.from({length:SIZE},()=>Array(SIZE).fill(false));const set=(x,y,v)=>{if(x>=0&&y>=0&&x<SIZE&&y<SIZE){m[y][x]=Boolean(v);fn[y][x]=true;}};
  const finder=(cx,cy)=>{for(let dy=-4;dy<=4;dy++)for(let dx=-4;dx<=4;dx++){const d=Math.max(Math.abs(dx),Math.abs(dy));set(cx+dx,cy+dy,d!==2&&d!==4);}};
  finder(3,3);finder(SIZE-4,3);finder(3,SIZE-4);
  for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++)set(30+dx,30+dy,Math.max(Math.abs(dx),Math.abs(dy))!==1);
  for(let i=8;i<SIZE-8;i++){if(m[6][i]===null)set(i,6,i%2===0);if(m[i][6]===null)set(6,i,i%2===0);}
  const format=formatBits(mask);for(let i=0;i<=5;i++)set(8,i,(format>>>i)&1);set(8,7,(format>>>6)&1);set(8,8,(format>>>7)&1);set(7,8,(format>>>8)&1);for(let i=9;i<15;i++)set(14-i,8,(format>>>i)&1);for(let i=0;i<8;i++)set(SIZE-1-i,8,(format>>>i)&1);for(let i=8;i<15;i++)set(8,SIZE-15+i,(format>>>i)&1);set(8,SIZE-8,true);
  const stream=words.flatMap(byte=>Array.from({length:8},(_,bit)=>(byte>>>(7-bit))&1));let index=0,up=true;
  for(let right=SIZE-1;right>=1;right-=2){if(right===6)right--;for(let offset=0;offset<SIZE;offset++){const y=up?SIZE-1-offset:offset;for(let side=0;side<2;side++){const x=right-side;if(fn[y][x])continue;const raw=stream[index++]||0;m[y][x]=Boolean(raw^(maskBit(mask,x,y)?1:0));}}up=!up;}
  return m;
}
function penalty(matrix){let score=0,dark=0;const size=matrix.length;
  for(let y=0;y<size;y++){let run=matrix[y][0],length=1;for(let x=1;x<size;x++){if(matrix[y][x]===run)length++;else{if(length>=5)score+=3+length-5;run=matrix[y][x];length=1;}if(x>=10){const pattern=matrix[y].slice(x-10,x+1).map(Boolean).map(Number).join('');if(pattern==='00001011101'||pattern==='10111010000')score+=40;}}if(length>=5)score+=3+length-5;}
  for(let x=0;x<size;x++){let run=matrix[0][x],length=1;for(let y=1;y<size;y++){if(matrix[y][x]===run)length++;else{if(length>=5)score+=3+length-5;run=matrix[y][x];length=1;}if(y>=10){const pattern=matrix.slice(y-10,y+1).map(row=>Number(row[x])).join('');if(pattern==='00001011101'||pattern==='10111010000')score+=40;}}if(length>=5)score+=3+length-5;}
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){if(matrix[y][x])dark++;if(x<size-1&&y<size-1&&matrix[y][x]===matrix[y][x+1]&&matrix[y][x]===matrix[y+1][x]&&matrix[y][x]===matrix[y+1][x+1])score+=3;}
  score+=Math.floor(Math.abs(dark*100/(size*size)-50)/5)*10;return score;
}
export function createQrMatrix(text){const bytes=dataCodewords(text),words=[...bytes,...remainder(bytes,ECC_CODEWORDS)];let best=null,bestScore=Infinity;for(let mask=0;mask<8;mask++){const candidate=buildMatrix(words,mask),cost=penalty(candidate);if(cost<bestScore){best=candidate;bestScore=cost;}}return best;}
