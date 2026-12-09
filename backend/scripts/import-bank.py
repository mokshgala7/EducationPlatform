"""Run with the authoritative PDF as argument and Poppler pdftotext on PATH."""
import json, re, subprocess, sys
from pathlib import Path
text = subprocess.check_output(["pdftotext","-layout",sys.argv[1],"-"], text=True).replace("\f","\n")
categories = ["Reasoning ability","Business acumen","Financial acumen","Overall personality (workplace judgement)","Empathy","Leadership","Ownership","Work ethics"]
out=[]
pattern = re.compile(r'^\s*([ABC]-\d{3}) \| (Easy|Medium|Difficult) \| (\d+) marks \| (\d+)-(\d+) sec \| (MCQ|Typed response)\s*$',re.M)
matches=list(pattern.finditer(text))
compact=lambda s:" ".join(s.split())
for i,m in enumerate(matches):
    key,diff,marks,lo,hi,kind=m.groups()
    n=int(key[-3:]); group=key[0]
    source=text[m.end():matches[i+1].start() if i+1<len(matches) else len(text)]
    source=re.split(r'\n\s*(?:Confidential \||'+'|'.join(re.escape(c)+r'\s*\n' for c in categories)+')',source)[0]
    prompt,rest=source.strip().split("Answer:",1)
    ans,ex=rest.split("Explanation:",1)
    stem=re.sub(r'^\d+\.\s*','',prompt)
    parts=re.split(r'(?<!\S)([A-F])\)[ \t]*',stem)
    options={letter:compact(value) for letter,value in zip(parts[1::2],parts[2::2])}
    stem=compact(parts[0].split("Response:")[0])
    if n in (2,3,7):stem=stem.split("?")[0]+"?" if n==2 or (n==7 and group!="A") else stem.split(".")[0]+"." if n==7 else "Solve the shape equation. Use standard order of operations."
    category=next(c for c,end in zip(categories,[10,17,24,30,35,41,46,50]) if n<=end)
    memory=None
    correct=ans.strip()[0] if kind=="MCQ" else compact(ans)
    if n in (8,9):
        memory="word" if n==8 else "number"
        stem="Enter the "+("word" if n==8 else "six-digit number")+" that was displayed earlier in the assessment."
        options={}; correct=""; ex="Recall the assigned "+memory+" exactly.";kind="Typed response"
    if n in (2,7):
        assert len(options)==4,(key,parts)
        options={k:"Tile "+k for k in options}
    if options: assert correct in options and all(options.values()),key
    out.append(dict(id=key,setId=group,category=category,difficulty=diff,marks=int(marks),minSeconds=int(lo),maxSeconds=int(hi),kind="mcq" if options else "typed",stem=stem,options=options,correct=correct,explanation=compact(ex),memory=memory,visual=key if n in (2,3,7) else None))
for group in "ABC":
    qs=[q for q in out if q['setId']==group]
    assert len(qs)==len({q['id'] for q in qs})==50
    assert [sum(q['marks'] for q in qs if q['category']==c) for c in categories]==[300,220,220,160,140,200,160,100]
    assert [sum(q['difficulty']==d for q in qs) for d in ["Easy","Medium","Difficult"]]==[30,15,5]
dest=Path(__file__).resolve().parents[1]/"private"/"bank.json"
dest.parent.mkdir(exist_ok=True)
dest.write_text(json.dumps(out,ensure_ascii=False,indent=2)+"\n")
