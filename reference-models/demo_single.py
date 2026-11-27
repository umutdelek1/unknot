import numpy as np, networkx as nx
from scipy.optimize import linprog
M,S1,S2,L,D=range(5); names=["M","S1","S2","L","D"]
inv=[(M,S1,48000,40),(M,S2,31000,25),(D,M,62000,35),(S1,L,9000,20),(S2,L,7500,15),
     (S1,S2,12000,30),(M,L,15000,10),(S2,M,6000,45),(D,L,5500,12),(L,D,3000,18)]
W=10**4
def lp(out,budget):
    m=len(inv); A=np.zeros((5,m))
    for i,(d,c,a,_) in enumerate(inv): A[c,i]+=1; A[d,i]-=1
    cost=-np.array([W+age for *_,age in inv],float)
    r=linprog(cost,A_ub=-A,b_ub=budget,bounds=[(0,o) for o in out],method="highs")
    return r.x, A@r.x
def mincost(out,budget):
    """kasa dugumlu dolasim: negatif cevrim iptali ile ayni optimumu networkx min-cost flow ile dogrula"""
    G=nx.DiGraph(); K='K'
    # dolasimi min-cost-flow'a cevir: maliyeti negatif kenarlari doyurup talep olarak isle
    dem={n:0 for n in list(range(5))+[K]}
    for i,(d,c,a,age) in enumerate(inv):
        if out[i]<=0: continue
        # negatif maliyetli kenar d->c: once doyur, ters kenar c->d maliyet +w kapasite out
        u=f"e{i}"
        G.add_edge(c,d,capacity=int(out[i]),weight=W+age, key=i)  # geri alma kenari
        dem[d]+=int(out[i]); dem[c]-=int(out[i])
    for n in range(5):
        if budget[n]>0: G.add_edge(K,n,capacity=int(budget[n]),weight=0)
        G.add_edge(n,K,weight=0)
    for n,v in dem.items(): G.add_node(n,demand=-v)
    f=nx.min_cost_flow(G)
    x=[]
    for i,(d,c,a,age) in enumerate(inv):
        if out[i]<=0: x.append(0); continue
        x.append(int(out[i])-f[c][d])
    return np.array(x,float)
