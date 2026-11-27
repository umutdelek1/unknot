import numpy as np
from scipy.optimize import linprog
names=["M","S1","S2","L","D"]; M,S1,S2,L,D=range(5)
# (debtor, creditor, amount EUR, due days ago)
inv=[(M,S1,48000,40),(M,S2,31000,25),(D,M,62000,35),(S1,L,9000,20),(S2,L,7500,15),
     (S1,S2,12000,30),(M,L,15000,10),(S2,M,6000,45),(D,L,5500,12),(L,D,3000,18)]
def solve_lex(out, budget):
    m=len(inv); A=np.zeros((5,m))
    for i,(d,c,a,_) in enumerate(inv): A[c,i]+=1; A[d,i]-=1
    bnd=[(0,o) for o in out]
    r1=linprog(-np.ones(m),A_ub=-A,b_ub=budget,bounds=bnd,method="highs"); best=-r1.fun
    w=np.array([age for *_,age in inv],float)
    r2=linprog(-w,A_ub=-A,b_ub=budget,A_eq=np.ones((1,m)),b_eq=[best],bounds=bnd,method="highs")
    x=np.round(r2.x,2); net=A@x
    return x,net
out=np.array([a for *_,a,_ in inv],float); G=out.sum()
print("brut",G)
# Tur 1: butce 0
x1,n1=solve_lex(out,np.zeros(5)); out1=out-x1
print("TUR1 kapanan",x1.sum(),"nakit",-n1[n1<0].sum(),"x",x1.tolist(),"net",n1.tolist())
# Tur 2: butce = kalan borclarin %10'u
pay=np.zeros(5)
for i,(d,c,a,_) in enumerate(inv): pay[d]+=out1[i]
b2=np.round(0.10*pay,0)
x2,n2=solve_lex(out1,b2); out2=out1-x2
print("TUR2 butceler",b2.tolist(),"toplam",b2.sum())
print("TUR2 kapanan",x2.sum(),"nakit",-n2[n2<0].sum(),"x",x2.tolist(),"net",n2.tolist())
print("TOPLAM kapanan",x1.sum()+x2.sum(),"pay",(x1.sum()+x2.sum())/G,"toplam nakit",-n2[n2<0].sum())
print("claims tur2 (butce+net):",(b2+n2).tolist(), "kasaya giren",b2.sum(),"cikan",(b2+n2).sum())
print("kalan",out2.tolist())
