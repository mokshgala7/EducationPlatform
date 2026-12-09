"""Draw the geometric items transcribed from evaluator pages 2–3, 14–15 and 26–27."""
from pathlib import Path
from html import escape
from string import ascii_uppercase
out=Path(__file__).resolve().parents[2]/"frontend/public/assets/assessment"
out.mkdir(exist_ok=True,parents=True)
def write(name,w,h,body,description):
    (out/(name+".svg")).write_text(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" role="img"><title>{escape(description)}</title>{body}</svg>')
def tile(x,y,r,c,filled):
    return ''.join(f'<rect x="{x+(i%c)*18}" y="{y+(i//c)*18}" width="18" height="18" fill="{("#222" if i in filled else "white")}" stroke="#222" stroke-width="1.5"/>' for i in range(r*c))
def label(x,y,text):
    return f'<text x="{x}" y="{y}" font-family="serif" font-size="25" fill="#111">{escape(text)}</text>'
data={
'A-002':(1,3,[[0],[1],[2]],[[0],[1],[0,1],[2]]),
'B-002':(1,3,[[2],[1],[0]],[[2],[0],[1,2],[1]]),
'C-002':(1,2,[[0],[1],[0]],[[1],[0],[0,1],[]]),
'A-007':(3,3,[[0],[4],[0,4],[2],[6],[2,6],[3],[8]],[[3,8],[0,8],[5,6],[3]]),
'B-007':(3,3,[[0,1],[2,5],[7,8]],[[0,3],[2,5],[6,7],[3,6]]),
'C-007':(3,3,[[0,4],[2,4],[4,8]],[[0,4],[3,7],[4,6],[2,4]])}
for key,(r,c,seq,choices) in data.items():
    cols=3 if len(seq)==8 else 4
    body=''
    for i,cells in enumerate(seq+[None]):
        x=8+i%cols*78;y=8+i//cols*76
        body+=tile(x,y,r,c,cells) if cells is not None else label(x+12,y+(r*18)//2+9,'?')
    write(key,cols*78,76*((len(seq)+cols)//cols),body,'Find the missing tile')
    for letter,cells in zip(ascii_uppercase,choices):
        write(key+'-'+letter,c*18+4,r*18+4,tile(2,2,r,c,cells),'Tile with filled cells '+(', '.join(str(i+1) for i in cells) or 'none')+' in reading order')
for group,first,second,a,b in [('A','triangle','circle',12,10),('B','square','diamond',15,8),('C','diamond','triangle',18,6)]:
    def shape(x,y,kind):
        if kind=='circle':return f'<circle cx="{x+10}" cy="{y+10}" r="9"/>'
        if kind=='square':return f'<rect x="{x}" y="{y}" width="19" height="19"/>'
        pts=[(10,0),(20,20),(0,20)] if kind=='triangle' else [(10,0),(20,10),(10,20),(0,10)]
        return '<polygon points="'+' '.join(f'{x+xx},{y+yy}' for xx,yy in pts)+'"/>'
    body=''
    for row,(parts,end) in enumerate([([first]*3,str(a)),([second]*2,str(b)),([first,second],'?')]):
        y=12+row*43
        for i,kind in enumerate(parts):
            body+=shape(6+i*55,y,kind)
            if i<len(parts)-1:body+=label(36+i*55,y+19,'+')
        body+=label(35+(len(parts)-1)*55,y+19,'= '+end)
    write(group+'-003',225,135,body,'Shape equations: '+first+' plus '+first+' plus '+first+' equals '+str(a)+'; two '+second+' shapes equal '+str(b)+'. Find one of each added together.')
