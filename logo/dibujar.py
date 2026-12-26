# Dibuja las propuestas de logo en SVG y una hoja para compararlas.
import math
K,B,L='#0b1030','#2b4aa8','#8fb4ff'
def star(cx,cy,r,w,h=None,k=K):
    h=h or r; q=w
    return f'<path fill="{k}" d="M{cx} {cy-h}Q{cx+q*.55} {cy-q*.9} {cx+r} {cy}Q{cx+q*.55} {cy+q*.9} {cx} {cy+h}Q{cx-q*.55} {cy+q*.9} {cx-r} {cy}Q{cx-q*.55} {cy-q*.9} {cx} {cy-h}Z"/>'
def half(cx,cy,r,q,h): # lado con luz
    return f'<path fill="{B}" d="M{cx} {cy-h}Q{cx+q*.55} {cy-q*.9} {cx+r} {cy}Q{cx+q*.55} {cy+q*.9} {cx} {cy+h}Z"/>'
def orbit(cx,cy,rx,ry,a,front,k=B,w=5):
    # anillo que se afina: dos elipses descentradas; solo delante o detrás
    sweep=1 if front else 0
    y2=ry-w
    return f'<g transform="rotate({a} {cx} {cy})"><path fill="{k}" d="M{cx-rx} {cy}A{rx} {ry} 0 0 {0 if front else 1} {cx+rx} {cy}A{rx} {y2} 0 0 {1 if front else 0} {cx-rx} {cy}Z"/></g>'
dot=lambda x,y,r=3,k=K:f'<circle cx="{x}" cy="{y}" r="{r}" fill="{k}"/>'
dia=lambda x,y,r=5,k=K:f'<path fill="{k}" d="M{x} {y-r*1.6}L{x+r} {y}L{x} {y+r*1.6}L{x-r} {y}Z"/>'
line=lambda x1,y1,x2,y2,w=2,k=K:f'<path stroke="{k}" stroke-width="{w}" d="M{x1} {y1}L{x2} {y2}"/>'
L1=orbit(100,100,82,24,-18,False)+star(100,100,46,13,78)+half(100,100,46,13,78)+orbit(100,100,82,24,-18,True,K,6)+star(160,48,9,3)+star(42,150,7,2.4,k=B)
# A cuya barra es la órbita, con una estrella en la punta
L2=f'<path fill="{K}" d="M100 34L52 166H68L104 62Z"/><path fill="{B}" d="M100 34L148 166H126L90 62Z"/>'+orbit(100,122,78,17,-14,True,K,6)+star(100,28,13,4,22)+star(166,72,8,2.6,k=B)
# luna que abraza la estrella
L3=f'<path fill="{K}" d="M128 38A66 66 0 1 0 162 120A54 54 0 1 1 128 38Z"/><path fill="{B}" d="M42 126A66 66 0 0 0 162 120A60 60 0 0 1 42 126Z"/>'+star(122,88,27,8,46)+half(122,88,27,8,46)+line(122,144,122,166)+dia(122,176,4)
# perfil con coleta hecha de trazos
L4=f'<circle cx="100" cy="100" r="80" fill="none" stroke="{K}" stroke-width="3"/><clipPath id="c4"><circle cx="100" cy="100" r="76"/></clipPath><g clip-path="url(#c4)"><path fill="{K}" d="M78 58C92 40 122 40 134 58C152 50 176 66 170 98C166 126 176 146 160 178L128 180C140 150 134 124 138 100C130 112 122 118 118 132C122 146 136 152 146 184H54C58 160 74 152 88 146L86 134C78 136 68 136 66 128C64 122 68 118 64 114C60 112 58 110 60 107L68 92C66 80 68 68 78 58Z"/><path fill="{B}" d="M140 62C160 66 162 86 157 104C152 130 162 150 146 182L136 182C152 148 142 126 148 100C151 84 150 72 140 62Z"/><path fill="#f3f4f8" d="M80 78C74 88 74 92 66 106C64 109 68 110 69 113C71 118 69 122 72 127C76 132 86 128 94 124C102 118 104 108 104 100C98 96 92 88 90 78C88 84 84 86 80 90Z"/><path stroke="{K}" stroke-width="2.5" fill="none" d="M75 98Q80 95 86 98"/></g>'+star(44,62,10,3.2,15,B)
# galaxia de dos brazos
def arm(a,k,t):
    p=[];q=[]
    for i in range(41):
        u=i/40; r=12+66*u; th=a+u*4.1; w=t*math.sin(math.pi*min(1,u*1.02))**.8+.4
        for s,l in((r+w,p),(r-w,q)): l.append((100+s*math.cos(th),100+s*.62*math.sin(th)))
    pts=p+q[::-1]; return f'<path fill="{k}" d="M'+'L'.join(f'{x:.1f} {y:.1f}' for x,y in pts)+'Z"/>'
L5='<g transform="rotate(-24 100 100)">'+arm(0,K,7)+arm(math.pi,B,7)+arm(.75,B,3)+arm(math.pi+.75,K,3)+'</g>'+star(100,100,17,5,32)+star(168,46,8,2.6)+star(32,150,7,2.4,k=B)
# alas que nacen de una estrella
def wing(m):
    g=''
    for i,(ln,an,w) in enumerate([(84,-62,9),(78,-44,9),(68,-25,8),(54,-5,7),(40,16,6)]):
        x,y=ln*math.cos(math.radians(an)),ln*math.sin(math.radians(an)); nx,ny=-y/ln*w,x/ln*w
        g+=f'<path fill="{K if i%2==0 else B}" d="M14 18Q{x*.45+nx*1.5:.1f} {y*.45+ny*1.5+14:.1f} {x:.1f} {y+6:.1f}Q{x*.5-nx:.1f} {y*.5-ny+8:.1f} 14 18Z"/>'
    return f'<g transform="translate(100 104) scale({m} 1)">{g}</g>'
L6=wing(1)+wing(-1)+star(100,104,17,5,58)+half(100,104,17,5,58)+dia(100,32,4)+dot(100,176,2.5)
# E de videojuego: tres filos cortados en diagonal, la órbita pasa por detrás
def blade(y,x2,k,h=20): return f'<path fill="{k}" d="M70 {y}H{x2}L{x2-16} {y+h}H70Z"/>'
E=f'<path fill="{K}" d="M52 36L74 50V150L52 164Z"/>'+blade(50,148,K)+blade(90,126,B)+blade(130,148,K)
L7=orbit(100,100,88,24,-20,False)+E+orbit(100,100,88,24,-20,True,K,6)+star(160,100,12,3.6,20)+star(34,42,8,2.6,k=B)
# cristal: rombo facetado con estrella calada
L8=f'<path fill="{K}" d="M100 14L158 84L100 186L42 84Z"/><path fill="{B}" d="M100 14L158 84L100 186Z"/><path fill="{L}" d="M100 14L122 78L158 84Z"/><path fill="#1c2f78" d="M100 14L78 78L42 84Z"/>'+star(100,92,30,8,56,'#f3f4f8')+dia(24,84,6)+dia(176,84,6,B)+star(164,34,9,3)+star(38,144,8,2.6,k=B)
# chica de espaldas mirando la estrella, melena al viento
L9=f'<path fill="{K}" d="M100 22A78 78 0 1 0 178 100A78 78 0 0 0 100 22ZM100 27A73 73 0 1 1 27 100A73 73 0 0 1 100 27Z"/><clipPath id="c9"><circle cx="100" cy="100" r="73"/></clipPath><g clip-path="url(#c9)"><path fill="{B}" d="M20 152Q60 138 100 150T180 146V180H20Z"/><path fill="{K}" d="M66 180Q68 140 88 130H106Q124 138 128 180Z"/><path fill="{K}" d="M96 68C114 66 122 82 118 100C130 112 150 112 168 104C158 122 142 128 130 126C142 136 156 138 166 134C152 150 130 150 118 142C120 152 126 160 134 164C114 166 102 156 98 146C94 156 84 162 74 160C82 150 80 136 78 122C74 104 72 72 96 68Z"/><path fill="{L}" d="M108 84C112 104 126 118 146 119C128 124 110 112 108 84Z"/><path fill="{B}" d="M98 92C98 116 104 136 122 146C104 142 92 122 98 92Z"/></g>'+star(66,64,13,4,24)+star(140,58,7,2.4,k=B)
ALL=[('1','Estrella guía',L1),('5','Galaxia',L5),('3','Luna y estrella',L3),('7','E en órbita',L7),('8','Cristal',L8),('9','Viajera',L9)]
import pathlib; D=pathlib.Path(__file__).parent
for n,_,s in ALL+[('2','',L2),('4','',L4),('6','',L6)]: (D/f'logo-{n}.svg').write_text(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">{s}</svg>',encoding='utf-8')
(D/'propuestas.html').write_text('<!DOCTYPE html><html lang="es"><meta charset="utf-8"><title>Propuestas de logo</title><style>body{margin:0;padding:24px;background:#f3f4f8;color:#0b1030;font:16px "Segoe UI",sans-serif}main{display:grid;grid-template-columns:repeat(3,1fr);gap:20px;max-width:960px;margin:auto}figure{margin:0;text-align:center}figure>svg{width:100%;max-width:230px}.s{display:flex;gap:14px;justify-content:center;align-items:center;margin-top:8px}.s svg{width:44px;height:44px}.s svg+svg{width:22px;height:22px}</style><main>'+''.join(f'<figure><svg viewBox="0 0 200 200">{s}</svg><figcaption>{n}. {t}</figcaption><div class="s"><svg viewBox="0 0 200 200">{s}</svg><svg viewBox="0 0 200 200">{s}</svg></div></figure>' for n,t,s in ALL)+'</main></html>',encoding='utf-8')
