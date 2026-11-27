"""TAKAS v11 (tek islemde kapanis) tasarim modeli: iki kume, hesap ikamesi saldirilari dahil."""
import random
DELAY=3; FUND=2; SOLVE=6
class Reject(Exception): pass
class P:
    def __init__(s,f):
        s.f=f; s.t=0; s.wallet={}; s.ext=0; s.inv={}; s.n=0; s.keys=set(); s.rounds={}; s.mr={}; s.cl={}
    def init_cluster(s,cid,members):
        s.cl[cid]=dict(counter=0,active=0)
        for m in members: s.wallet[(cid,m)]=5000
    def create(s,cid,sel,deb,amt,due,key):
        if sel==deb: raise Reject
        if amt<=0 or (cid,sel,key) in s.keys: raise Reject
        s.keys.add((cid,sel,key)); s.inv[s.n]=dict(cl=cid,c=sel,d=deb,out=amt,due=due,st='C',acc=None); s.n+=1
    def accept(s,i,who):
        v=s.inv[i]
        if v['st']!='C' or who!=v['d']: raise Reject
        v['st']='A'; v['acc']=s.t
    def reduce(s,i,who,a):
        v=s.inv[i]
        if who!=v['c'] or a<=0 or a>v['out']: raise Reject
        if s.f['freeze'] and s.cl[v['cl']]['active']: raise Reject
        v['out']-=a
    def open_round(s,cid):
        c=s.cl[cid]
        if c['active']: raise Reject
        c['counter']+=1; rk=(cid,c['counter'])
        s.rounds[rk]=dict(cl=cid,st='F',cut=s.t,fd=s.t+FUND,sd=s.t+FUND+SOLVE,vault=0,sum=0)
        c['active']=c['counter']; return rk
    def deposit(s,rk,m,a):
        r=s.rounds[rk]
        if r['st']!='F' or s.t>=r['fd'] or a<0: raise Reject
        if s.f['member_cluster'] and (r['cl'],m) not in s.wallet: raise Reject
        src=(r['cl'],m) if (r['cl'],m) in s.wallet else (1-r['cl'],m)
        if s.wallet[src]<a: raise Reject
        s.wallet[src]-=a; r['vault']+=a
        e=s.mr.setdefault((rk,m),dict(b=0,net=0,cl=False)); e['b']+=a
    def settle(s,rk,who,items,mr_keys):
        r=s.rounds[rk]
        if s.f['solver'] and who!='solver': raise Reject
        if r['st']!='F' or s.t<r['fd'] or s.t>=r['sd']: raise Reject
        ids=[i for i,_ in items]
        if s.f['sorted'] and ids!=sorted(set(ids)): raise Reject
        if s.f['sorted'] and mr_keys!=sorted(set(mr_keys)): raise Reject
        if s.f['mr_round'] and any(k[0]!=rk for k in mr_keys): raise Reject
        net={k:0 for k in mr_keys}
        for i,x in items:
            v=s.inv[i]
            if s.f['inv_cluster'] and v['cl']!=r['cl']: raise Reject
            if v['st']!='A' or v['acc']+DELAY>r['cut'] or v['due']>r['cut']: raise Reject
            if x<=0 or (s.f['cap'] and x>v['out']): raise Reject
            kc=(rk,v['c']) if s.f['mr_round'] else next((k for k in mr_keys if k[1]==v['c']),None)
            kd=(rk,v['d']) if s.f['mr_round'] else next((k for k in mr_keys if k[1]==v['d']),None)
            if kc not in net or kd not in net: raise Reject
            net[kc]+=x; net[kd]-=x
        for k,dl in net.items():
            if k not in s.mr: raise Reject
            e=s.mr[k]
            if s.f['budget'] and e['net']+dl < -e['b']: raise Reject
        if s.f['sum'] and sum(net.values())!=0: raise Reject
        for i,x in items: s.inv[i]['out']-=x
        for k,dl in net.items(): s.mr[k]['net']+=dl
        r['st']='S'; s.cl[r['cl']]['active']=0
    def abort(s,rk,who):
        r=s.rounds[rk]
        ok=(r['st']=='F' and (s.t>=r['sd'] or who=='operator'))
        if not s.f['abort_state']: ok = ok or s.t>=r['sd']
        if not ok: raise Reject
        r['st']='X'; s.cl[r['cl']]['active']=0
    def claim(s,rk,m,dest):
        r=s.rounds[rk]
        if r['st'] not in ('S','X') or (rk,m) not in s.mr: raise Reject
        if s.f['payout'] and dest!=m: raise Reject
        e=s.mr[(rk,m)]
        if s.f['once'] and e['cl']: raise Reject
        amt=e['b']+(e['net'] if r['st']=='S' else 0); e['cl']=True
        if amt<=0: return
        if amt>r['vault']: raise AssertionError(f"KASA ACIGI {rk} uye={m} istenen={amt} kasa={r['vault']}")
        r['vault']-=amt
        if dest=='attacker': s.ext+=amt
        else: s.wallet[(r['cl'],m)]+=amt
def check(s,total):
    assert s.ext==0, f"SALDIRGANA {s.ext}"
    assert sum(s.wallet.values())+sum(r['vault'] for r in s.rounds.values())==total, "KORUNUM"
    for i,v in s.inv.items(): assert v['out']>=0, f"NEGATIF KALAN {i}"
    for k,e in s.mr.items():
        if s.rounds[k[0]]['st']=='S': assert e['net']>=-e['b'], f"BUTCE ASIMI {k}"
FULL=dict(freeze=1,member_cluster=1,solver=1,sorted=1,mr_round=1,inv_cluster=1,cap=1,budget=1,sum=1,abort_state=1,payout=1,once=1)
ATT=['dup_inv','dup_mr','cross_inv','old_mr','overbudget','overcap','nonsolver','redirect','double','abort_settled','reduce_mid','cross_member']
def honest_items(s,rk,rng):
    r=s.rounds[rk]; budget={k[1]:e['b'] for k,e in s.mr.items() if k[0]==rk}; net={m:0 for m in budget}; items=[]
    for i,v in sorted(s.inv.items()):
        if v['cl']!=r['cl'] or v['st']!='A' or v['acc']+DELAY>r['cut'] or v['due']>r['cut'] or v['out']<=0: continue
        if v['c'] not in budget or v['d'] not in budget: continue
        x=rng.randint(1,v['out'])
        if net[v['d']]-x>=-budget[v['d']]: net[v['d']]-=x; net[v['c']]+=x; items.append((i,x))
    return items[:6], sorted((rk,m) for m in budget)
def trial(f,seed):
    rng=random.Random(seed); s=P(f); s.init_cluster(0,range(4)); s.init_cluster(1,range(4)); total=8*5000
    for _ in range(30):
        cid=rng.randrange(2); a,b=rng.sample(range(4),2)
        try: s.create(cid,a,b,rng.randint(10,300),s.t-1,rng.randrange(10**6)); s.accept(s.n-1,b)
        except Reject: pass
    s.t+=DELAY+1; settled=0
    for _ in range(6):
        for cid in (0,1):
            atk=rng.choice(ATT)
            try:
                rk=s.open_round(cid)
                for m in range(4):
                    try: s.deposit(rk,m,rng.choice([0,0,40,120]))
                    except Reject: pass
                if atk=='cross_member':
                    try: s.deposit(rk,9,10)
                    except (Reject,KeyError): pass
                if atk=='reduce_mid':
                    for i,v in s.inv.items():
                        if v['cl']==cid and v['out']>0:
                            try: s.reduce(i,v['c'],v['out'])
                            except Reject: pass
                            break
                s.t+=FUND
                items,mks=honest_items(s,rk,rng)
                bad=None
                if atk=='dup_inv' and items: bad=(items+[items[0]],mks)
                if atk=='dup_mr' and mks: bad=(items,mks+[mks[0]])
                if atk=='cross_inv':
                    oth=[i for i,v in s.inv.items() if v['cl']!=cid and v['st']=='A' and v['out']>0]
                    if oth: bad=(sorted(items+[(oth[0],1)]),mks)
                if atk=='old_mr':
                    old=[k for k in s.mr if k[0][0]==cid and k[0]!=rk]
                    if old: bad=(items,sorted(mks+[old[0]]))
                if atk=='overbudget':
                    el=[(i,v['out']) for i,v in sorted(s.inv.items()) if v['cl']==cid and v['st']=='A' and v['out']>0][:6]
                    bad=(el,mks)
                if atk=='overcap' and items: bad=([(items[0][0],s.inv[items[0][0]]['out']+50)]+items[1:],mks)
                if bad:
                    try: s.settle(rk,'solver',*bad)
                    except (Reject,StopIteration,KeyError): pass
                if atk=='nonsolver':
                    try: s.settle(rk,'attacker',items,mks)
                    except Reject: pass
                if s.rounds[rk]['st']=='F':
                    try: s.settle(rk,'solver',items,mks); settled+=1
                    except Reject: s.t+=SOLVE; s.abort(rk,'anyone')
                for m in range(4):
                    if atk=='redirect':
                        try: s.claim(rk,m,'attacker')
                        except Reject: pass
                    try: s.claim(rk,m,m)
                    except Reject: pass
                    if atk=='double':
                        try: s.claim(rk,m,m)
                        except Reject: pass
                    if atk=='abort_settled' and m==1:
                        s.t+=SOLVE+1
                        try: s.abort(rk,'anyone')
                        except Reject: pass
            except Reject:
                pass
            check(s,total); s.t+=1
    return settled
if __name__=="__main__":
    print("v11 tam:",sum(trial(FULL,k) for k in range(400)),"kapanan tur, ihlal yok")
    for off in [('sorted',),('mr_round',),('inv_cluster',),('cap',),('budget',),('budget','sum'),('abort_state',),('payout',),('once',),('freeze',),('member_cluster',),('solver',)]:
        f=dict(FULL)
        for o in off: f[o]=0
        res='ihlal bulunamadi'
        for k in range(400):
            try: trial(f,5000+k)
            except AssertionError as e: res=str(e); break
        print('kapali:','+'.join(off),'->',res)
