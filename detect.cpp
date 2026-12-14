// Input is decoded, oriented YUV420p. Chroma samples cover 2x2 pixels.
#include <algorithm>
#include <cstdio>
#include <vector>
#include <cmath>
using namespace std;
struct Point {int x,y,s;};
int main(int argc,char**argv){
 int w=atoi(argv[1]),h=atoi(argv[2]),n=w*h,W=w/2,H=h/2;
 vector<unsigned char>a(n*3/2),b(a.size()),c(a.size());
 vector<Point> peaks,keep;
 while(fread(a.data(),1,a.size(),stdin)==a.size()){
  auto u=a.data()+n,v=u+n/4,old=c.data()+n;
  peaks.clear();keep.clear();
  for(int y=7;y<H-7;y++)for(int x=7;x<W-7;x++){
   int i=y*W+x,j=y*2*w+x*2;
   if(u[i]>115||v[i]<91||v[i]>150||u[i]>u[i-1]||u[i]>=u[i+1]||u[i]>u[i-W]||u[i]>=u[i+W])continue;
   int lum=max({a[j],a[j+1],a[j+w],a[j+w+1]});
   if(lum<112)continue;
   int du=old[i]-u[i],dy=lum-max({c[j],c[j+1],c[j+w],c[j+w+1]});
   if(du<9 && dy<28)continue;
   int k=y>H*.54?7:4;
   int contrast=(u[i-k]+u[i+k]+u[i-k*W]+u[i+k*W])/4-u[i];
   if(contrast<10)continue;
   int score=contrast+min(60,du)+min(100,dy)/3+(lum-150)/2+110-u[i]-abs(v[i]-120)/2;
   if(score>=41)peaks.push_back({2*x+1,2*y+1,score});
  }
  sort(peaks.begin(),peaks.end(),[](Point x,Point y){return x.s>y.s;});
  for(auto p:peaks){
   bool skip=false; for(auto q:keep)if(abs(p.x-q.x)<16&&abs(p.y-q.y)<14)skip=true;
   if(skip)continue;
   keep.push_back(p);printf("%d %d %d ",p.x,p.y,p.s);if(keep.size()>=10)break;
  }
  puts("");b.swap(c);a.swap(b);
 }
}
