import numpy as np
from demo_single import inv, lp, W
def cancel(out,budget):
    """Klein negatif cevrim iptali: kasa dugumlu grafta dolasim (ekibin dongu algoritmasinin maliyetli hali)"""
    K=5; n=6; x=[0]*len(inv); kin=[0]*5; kout=[0]*5   # kin: K->m nakit, kout: m->K
    while True:
        # artik kenarlar: (u,v,kapasite,maliyet,etiket)
        E=[]
        for i,(d,c,a,age) in enumerate(inv):
            if out[i]-x[i]>0: E.append((d,c,out[i]-x[i],-(W+age),('f',i)))
            if x[i]>0: E.append((c,d,x[i],(W+age),('b',i)))
        for m in range(5):
            if budget[m]-kin[m]>0: E.append((K,m,budget[m]-kin[m],0,('kin',m)))
            if kin[m]>0: E.append((m,K,kin[m],0,('kin_b',m)))
            E.append((m,K,10**12,0,('kout',m)))
            if kout[m]>0: E.append((K,m,kout[m],0,('kout_b',m)))
        dist=[0]*n; pred=[None]*n; last=None
        for _ in range(n):
            last=None
            for e in E:
                u,v,cap,c,_=e
                if dist[u]+c<dist[v]: dist[v]=dist[u]+c; pred[v]=e; last=v
        if last is None: break
        for _ in range(n): last=pred[last][0]
        cyc=[]; v=last
        while True:
            e=pred[v]; cyc.append(e); v=e[0]
            if v==last: break
        delta=min(e[2] for e in cyc)
        for u,v,cap,c,(k,i) in cyc:
            if k=='f': x[i]+=delta
            elif k=='b': x[i]-=delta
            elif k=='kin': kin[i]+=delta
            elif k=='kin_b': kin[i]-=delta
            elif k=='kout': kout[i]+=delta
            elif k=='kout_b': kout[i]-=delta
    return np.array(x,float)
out=np.array([a for *_,a,_ in inv],float)
c1=cancel(out,[0]*5); l1,_=lp(out,np.zeros(5))
print("T1 cevrim iptali",c1.sum(),"LP",l1.sum(),"ayni x",np.allclose(c1,l1))
out1=out-c1; pay=np.zeros(5)
for i,(d,c,a,_) in enumerate(inv): pay[d]+=out1[i]
b2=np.round(0.10*pay)
c2=cancel(out1,list(b2)); l2,n2=lp(out1,b2)
A=np.zeros((5,len(inv)))
for i,(d,c,a,_) in enumerate(inv): A[c,i]+=1; A[d,i]-=1
nc=A@c2
print("T2 cevrim iptali",c2.sum(),"nakit",-nc[nc<0].sum(),"LP",l2.sum(),"ayni x",np.allclose(c2,l2))
print("x1",c1.tolist()); print("x2",c2.tolist()); print("b2",b2.tolist(),"cekimler",(b2+nc).tolist())
print("fatura sayisi T1",int((c1>0).sum()),"T2",int((c2>0).sum()))
