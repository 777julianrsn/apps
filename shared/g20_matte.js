// Soft edges around the projected phone image. Profile is a final guard for the instrument tracks.
function mapAlpha(x,y,p) {
 const u=x-p.hole[0],v=y-p.hole[1],rows=p.profile,yy=y+.5;
 if(v<=0||v>=479||u<=0||u>=1087||yy>=rows[rows.length-1][0])return 0;
 const smooth=q=>q<0?0:q>1?1:q*q*(3-2*q);
 let i=1;while(rows[i][0]<yy)i++;
 const a=rows[i-1],b=rows[i],t=(yy-a[0])/(b[0]-a[0]);
 const left=a[1]+(b[1]-a[1])*t,right=a[2]+(b[2]-a[2])*t;
 const m=rows[0][1]===516,s=rows[0][1]===710,g=p.hole[0]>500;
 const norm=(v-212)/245,offset=norm*norm*(g?62:93);
 const w=g?190:s?238:245;
 const side=smooth((Math.min(u,1087-u)-offset-(s?116:12))/w);
 const top=smooth(v/155),bottom=smooth(((m?418:448)-v)/140);
 const contour=smooth(Math.min(x-left,right-x,rows[rows.length-1][0]-yy)/85);
 const shoulder=m?smooth((Math.min(u,1087-u)-50-77*smooth((v-130)/208))/215):1;
 return Math.round(222*top*bottom*side*contour*shoulder)
}

module.exports={mapAlpha};
