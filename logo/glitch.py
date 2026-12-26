# Segunda línea: hacker digital. Plata, azul y cortes de fallo sobre fondo oscuro.
import pathlib
W,S1,B,D,C,M='#f4f7ff','#a9b8e6','#3b5bff','#0a0f2c','#4fe3ff','#ff4fd8'
def star(cx,cy,r,q,h,k): return f'<path fill="{k}" d="M{cx} {cy-h}Q{cx+q*.55} {cy-q*.9} {cx+r} {cy}Q{cx+q*.55} {cy+q*.9} {cx} {cy+h}Q{cx-q*.55} {cy+q*.9} {cx-r} {cy}Q{cx-q*.55} {cy-q*.9} {cx} {cy-h}Z"/>'
def bar(x,y,w,h,k): return f'<rect x="{x}" y="{y}" width="{w}" height="{h}" fill="{k}"/>'
def win(x,y,w,h): return f'<rect x="{x}" y="{y}" width="{w}" height="{h}" fill="{D}" stroke="{W}" stroke-width="3"/>'+bar(x,y,w,9,B)+bar(x+w-9,y+2.5,4,4,W)
def halo(y=38,rx=58,ry=14): # halo partido en tres tramos
    e=f'<ellipse cx="100" cy="{y}" rx="{rx}" ry="{ry}" fill="none" stroke="%s" stroke-width="%s" pathLength="100" stroke-dasharray="%s" transform="rotate(-9 100 {y})"/>'
    return e%(C,7,'22 78')+e%(W,7,'0 27 31 42')+e%(B,7,'0 64 27 9')
def cut(id,body,slices): # corta el dibujo en franjas y desplaza algunas
    o='';y=0
    for i,(h,dx) in enumerate(slices):
        o+=f'<clipPath id="{id}{i}"><rect x="-20" y="{y}" width="240" height="{h+.4}"/></clipPath>'
        if dx: o+=f'<g clip-path="url(#{id}{i})"><g transform="translate({dx*1.7} 0)" opacity=".95">{body(C if dx>0 else M)}</g></g>'
        o+=f'<g clip-path="url(#{id}{i})"><g transform="translate({dx} 0)">{body(None)}</g></g>'; y+=h
    return o
def st(k): return star(100,112,54,16,76,k or W)+('' if k else f'<path fill="{S1}" d="M100 36Q108.8 97.6 154 112Q108.8 126.4 100 188Z"/>')
G1=halo(34,54,13)+cut('a',st,[(84,0),(10,9),(26,0),(9,-10),(71,0)])+bar(24,88,22,5,B)+bar(152,130,26,5,C)+bar(160,140,10,4,M)+bar(34,98,10,4,W)
# S hecha de dos ganchos con punta
def s(k):
    a=k or W; b=k or B
    return f'<path fill="{a}" d="M150 52L132 72H88Q76 72 76 83T88 94H112L96 114H86Q52 114 52 83T86 52Z"/><path fill="{b}" d="M50 164L68 144H112Q124 144 124 133T112 122H88L104 102H114Q148 102 148 133T114 164Z"/>'
G2=halo(28,50,11)+cut('b',s,[(66,0),(8,8),(44,0),(8,-9),(74,0)])+star(166,78,9,3,17,W)+bar(28,122,20,5,C)+bar(158,140,18,5,M)
# ojo con ventana encima
G3=(f'<path fill="{W}" d="M18 96Q58 44 118 50Q160 56 184 96Q150 74 112 72Q58 70 34 104L14 112Z"/>'
 f'<clipPath id="e"><path d="M34 104Q58 70 112 72Q150 74 184 96Q162 146 108 146Q58 146 34 104Z"/></clipPath><g clip-path="url(#e)"><ellipse cx="108" cy="106" rx="35" ry="43" fill="{B}"/><path fill="{C}" d="M78 122Q108 158 138 122Q132 149 108 149T78 122Z"/><ellipse cx="108" cy="104" rx="35" ry="43" fill="none" stroke="{S1}" stroke-width="4"/></g>'+star(108,104,17,5,27,W)
 +f'<path stroke="{S1}" stroke-width="5" stroke-linecap="round" fill="none" d="M60 141Q106 166 156 134"/>'+win(118,112,62,42)+bar(126,128,34,4,C)+bar(126,136,46,4,S1)+bar(126,144,22,4,M)+bar(8,126,30,5,C)+bar(22,136,14,4,M)+bar(168,62,24,5,B))
ALL=[('10','Estrella con halo',G1),('11','S digital',G2),('12','El ojo',G3)]
D_=pathlib.Path(__file__).parent
svg=lambda s,p='':f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"{p}>{s}</svg>'
for n,_,x in ALL: (D_/f'logo-{n}.svg').write_text(svg(x),encoding='utf-8')
(D_/'propuestas-hacker.html').write_text('<!DOCTYPE html><html lang="es"><meta charset="utf-8"><title>Logos hacker</title><style>body{margin:0;padding:28px;background:#0a0f2c;color:#f4f7ff;font:16px "Segoe UI",sans-serif}main{display:grid;grid-template-columns:repeat(3,1fr);gap:20px;max-width:960px;margin:auto}figure{margin:0;text-align:center}figure>svg{width:100%;max-width:260px}.s{display:flex;gap:16px;justify-content:center;align-items:center;margin-top:10px}.s svg{width:48px}.s svg+svg{width:26px}</style><main>'+''.join(f'<figure>{svg(x)}<figcaption>{n}. {t}</figcaption><div class="s">{svg(x)}{svg(x)}</div></figure>' for n,t,x in ALL)+'</main></html>',encoding='utf-8')
