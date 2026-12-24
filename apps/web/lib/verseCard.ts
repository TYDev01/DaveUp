// The verse image designs, drawn exactly as in Dv.html (VerseCards).
export const CARD_DESIGNS = ["Dawn", "Night", "Olive", "Still", "Summit", "Bold"] as const;
export type CardDesign = (typeof CARD_DESIGNS)[number];
export type CardSize = "Square" | "Portrait" | "Story" | "Wallpaper";
export const CARD_SIZES: [CardSize, string, string][] = [
  ["Square", "Square 1:1", "1080 x 1080"],
  ["Portrait", "Portrait 4:5", "1080 x 1350"],
  ["Story", "Status 9:16", "1080 x 1920"],
  ["Wallpaper", "Wallpaper", "1080 x 2340"],
];
type Paint = { ink: string; soft: string; accent: string; font: string; weight: number; left?: boolean; paint: () => void; foot: string };

/** The font names behind a CSS variable: canvas can't read variables itself. */
const family = (cssVar: string) => {
  const v = getComputedStyle(document.documentElement).getPropertyValue(cssVar).trim();
  return v ? `${v}, ` : "";
};

/** Load the faces before drawing, or the first image uses a fallback. */
export async function loadCardFonts(): Promise<void> {
  const faces = [["700", "--font-inter"], ["800", "--font-inter"], ["500", "--font-inter"], ["600", "--font-crimson"]] as const;
  await Promise.all(faces.map(([w, f]) => document.fonts.load(`${w} 40px ${family(f)}serif`))).catch(() => {});
}

export function drawCard(tpl: CardDesign, fmt: CardSize, verse: string, ref: string, name: string, scale: number): HTMLCanvasElement {
  const SIZES={Square:[1080,1080],Portrait:[1080,1350],Story:[1080,1920],Wallpaper:[1080,2340]};
  const [W,H]=SIZES[fmt] as [number,number]; const cv=document.createElement('canvas'); cv.width=Math.round(W*scale); cv.height=Math.round(H*scale);
  const x=cv.getContext('2d')!; x.scale(scale,scale);
  const SANS=`${family("--font-inter")}Inter, system-ui, sans-serif`, SERIF=`${family("--font-crimson")}'Crimson Text', Georgia, serif`;
  const grad=(stops: [number,string][])=>{const g=x.createLinearGradient(0,0,0,H); stops.forEach(s=>g.addColorStop(s[0],s[1])); return g;};
  const fill=(c: string|CanvasGradient)=>{x.fillStyle=c; x.fillRect(0,0,W,H);};
  const circle=(cx: number,cy: number,r: number,c: string)=>{x.fillStyle=c; x.beginPath(); x.arc(cx,cy,r,0,Math.PI*2); x.fill();};
  const ridge=(base: number,pts: number[],c: string)=>{x.fillStyle=c; x.beginPath(); x.moveTo(0,H); pts.forEach((p,i)=>x.lineTo(i*W/(pts.length-1),H-base-p)); x.lineTo(W,H); x.closePath(); x.fill();};
  const hill=(base: number,a: number,ph: number,c: string)=>{x.fillStyle=c; x.beginPath(); x.moveTo(0,H); for(let i=0;i<=W;i+=12){x.lineTo(i,H-base-a*Math.sin(i/230+ph));} x.lineTo(W,H); x.closePath(); x.fill();};
  const tall=fmt==='Story'||fmt==='Wallpaper';
  const T=({
    Dawn:{ink:'#2A1233',soft:'#4A2748',accent:'#8A1C4A',font:SANS,weight:700,paint:()=>{fill(grad([[0,'#FFE3C2'],[0.55,'#FFC49B'],[1,'#F48C7F']])); circle(W*0.82,H-(tall?330:150),tall?120:90,'#FFF1D6'); hill(tall?240:150,38,0.4,'#C65B6E'); hill(tall?170:105,46,2.4,'#7C2F5A'); hill(tall?90:55,30,4.1,'#3D1745');}, foot:'#FFF1D6'},
    Night:{ink:'#F4F7FF',soft:'#B4C2E8',accent:'#01FDFF',font:SANS,weight:700,paint:()=>{fill(grad([[0,'#020B24'],[0.7,'#04163F'],[1,'#123585']])); let s=7; for(let i=0;i<150;i++){s=(s*16807)%2147483647; const a=s%W; s=(s*16807)%2147483647; const b=s%H; circle(a,b,(i%11===0)?3.2:1.4,'rgba(255,255,255,'+(0.25+(i%5)*0.1)+')');} circle(W-130,125,48,'#E9F6FF'); circle(W-108,110,45,'#031032');}, foot:'#F4F7FF'},
    Olive:{ink:'#203024',soft:'#47594B',accent:'#5E6B1F',font:SERIF,weight:600,paint:()=>{fill('#F5F0E1'); x.strokeStyle='#8C9A52'; x.lineWidth=3; x.strokeRect(44,44,W-88,H-88);
      const branch=(ox: number,oy: number,dir: number)=>{x.save(); x.translate(ox,oy); x.scale(dir,dir); x.strokeStyle='#6F7F37'; x.lineWidth=6; x.beginPath(); x.moveTo(0,0); x.quadraticCurveTo(150,20,300,130); x.stroke(); for(let i=1;i<=7;i++){const t=i/8; const px=2*(1-t)*t*150+t*t*300, py=2*(1-t)*t*20+t*t*130; [-1,1].forEach(k=>{x.save(); x.translate(px,py); x.rotate(0.45+k*0.85); x.fillStyle=k>0?'#8C9A52':'#6F7F37'; x.beginPath(); x.ellipse(36,0,36,12,0,0,Math.PI*2); x.fill(); x.restore();});} x.restore();};
      const bs=tall?1:0.62; ([[70,84,1],[W-70,H-84,-1]] as [number,number,number][]).forEach(b=>{x.save(); x.translate(b[0],b[1]); x.scale(bs,bs); branch(0,0,b[2]); x.restore();});}, foot:'#203024'},
    Still:{ink:'#FFFFFF',soft:'#D6F3F1',accent:'#FFE59A',font:SERIF,weight:600,paint:()=>{fill(grad([[0,'#0B4F5C'],[0.6,'#0F6E75'],[1,'#07343F']])); x.strokeStyle='rgba(255,255,255,0.16)'; x.lineWidth=4; for(let k=0;k<6;k++){const y=H-(tall?300:190)+k*(tall?48:30); x.beginPath(); for(let i=0;i<=W;i+=10){const yy=y+10*Math.sin(i/70+k*1.3); if(i===0)x.moveTo(i,yy); else x.lineTo(i,yy);} x.stroke();}}, foot:'#FFFFFF'},
    Summit:{ink:'#F8F5FF',soft:'#DDD6F3',accent:'#FFC857',font:SANS,weight:700,paint:()=>{fill(grad([[0,'#1B1B4B'],[0.65,'#4B3F8F'],[1,'#8E6BB5']])); const m=tall?1.5:1; ridge(60,[90,220,130,300,160,250,110].map(v=>v*m),'#5D4A99'); ridge(30,[170,90,230,100,180,80,190].map(v=>v*m),'#34295F'); ridge(0,[70,130,60,120,50,110,60].map(v=>v*m),'#171233');}, foot:'#F8F5FF'},
    Bold:{ink:'#FFFFFF',soft:'#F6DCE4',accent:'#FFD166',font:SANS,weight:800,left:true,paint:()=>{fill('#7A1033'); x.fillStyle='#8F1A41'; x.beginPath(); x.moveTo(W,0); x.lineTo(W,H*0.55); x.lineTo(W*0.38,0); x.closePath(); x.fill(); x.fillStyle='#FFD166'; x.fillRect(96,96,150,14);}, foot:'#FFFFFF'}
  } as Record<CardDesign,Paint>)[tpl];
  T.paint();
  const left=!!T.left, pad=96, maxW=W-pad*2, ax=left?pad:W/2;
  x.textAlign=left?'left':'center'; x.textBaseline='alphabetic';
  const area={Square:[235,850],Portrait:[270,1080],Story:[330,1370],Wallpaper:[760,1800]}[fmt] as [number,number];
  const wrap=(text: string,w: number)=>{const words=text.split(' '); const lines: string[]=[]; let cur=''; words.forEach(wd=>{const t=cur?cur+' '+wd:wd; if(x.measureText(t).width>w&&cur){lines.push(cur); cur=wd;} else cur=t;}); if(cur)lines.push(cur); return lines;};
  let size=T.font===SERIF?92:76, lines: string[]=[], lh=0;
  for(;size>30;size-=2){ x.font=T.weight+' '+size+'px '+T.font; lines=wrap(verse,maxW); lh=size*1.3; const widest=Math.max(...lines.map(l=>x.measureText(l).width)); if(widest<=maxW && lines.length*lh<=area[1]-area[0]-150) break; }
  const block=lines.length*lh+150; let y=area[0]+Math.max(0,(area[1]-area[0]-block)/2)+size;
  const nm=name?name+',':'';
  lines.forEach((l,i)=>{ if(i===0&&nm&&l.indexOf(nm)===0){ const total=x.measureText(l).width; let sx=left?ax:ax-total/2; x.textAlign='left'; x.fillStyle=T.accent; x.fillText(nm,sx,y); x.fillStyle=T.ink; x.fillText(l.slice(nm.length),sx+x.measureText(nm).width,y); x.textAlign=left?'left':'center'; } else { x.fillStyle=T.ink; x.fillText(l,ax,y);} y+=lh; });
  const parts=ref.split(', personalized'); y+=26; x.fillStyle=T.accent; x.font='800 38px '+SANS; x.fillText(parts.length>1?parts[0]!.toUpperCase():ref.toUpperCase(),ax,y);
  if(parts.length>1){ y+=50; x.fillStyle=T.soft; x.font='500 28px '+SANS; x.fillText('Personalized from the KJV. Not a Bible translation.',ax,y); }
  const fy=fmt==='Story'?H-190:(fmt==='Wallpaper'?H-250:H-62);
  x.font='800 34px '+SANS; x.textAlign='center'; const bw=x.measureText('DaveUp').width+56; x.fillStyle=tpl==='Olive'?'#F5F0E1':'rgba(0,0,0,0.32)'; x.beginPath(); if(x.roundRect)x.roundRect(W/2-bw/2,fy-42,bw,62,31); else x.rect(W/2-bw/2,fy-42,bw,62); x.fill(); x.fillStyle=T.foot; x.fillText('DaveUp',W/2,fy);
  return cv;
}
