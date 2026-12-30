// 可以认领的楼和场地。own:模型里属于它的顶层物体名(去掉 .001 这类尾号);
// 门窗、栏杆这些小件是全校共用的,按位置归到离得最近的那栋(见 FITTINGS)。
// 地面、道路、树不在这里:走路的碰撞和地面阴影跟它们绑在一起,单独换会穿帮。
export const PARTS = [
  ['gate', '校门', /^(gate|clock|board|ent_whiteseats)$/],
  ['b3', '3 号楼', /^b3(centre|wing|zig|ends|top|roof|tower|front|hallwalls|photo\d|columns|ceiling|sidebay|terrace|stair\d|annex\d|fence)$/],
  ['bld1_red', '1 号楼教学楼', /^bld1_red$/],
  ['bld1_grey', '1 号楼行政楼', /^bld1_grey$/],
  ['terrace', '二层平台和食堂', /^terrace(_umb)?$/],
  ['guoji', '国际楼', /^guoji$/],
  ['shiyan', '实验楼', /^shiyan$/],
  ['kongfei', '空飞楼', /^(kongfei|kfannex)$/],
  ['pink', '空飞班宿舍', /^pink(front)?$/],
  ['dehua', '德华楼', /^dehua$/],
  ['lifehall', '生活馆', /^(lifehall(_back)?|skylight)$/],
  ['jet', '强五战机', /^(jet|jetbase|membrane)$/],
  ['stand', '看台和操场设施', /^(fieldstand|fieldsteel)$/],
  ['pond', '景观池', /^pond$/],
  ['sidegate', '北侧门', /^sidegate$/],
  ['westcorner', '西区孔子像一带', /^westcorner$/],
];
export const FITTINGS = /^(g\d+x\d+|t1\w{0,3}|win_w|lw|ac|b3_ac|b3(bs|bw|fw|l|s|t|w)\d?|relief|balc_\w+|balcony|baluster|field_(kfg|kfw|rail|accage)|text)$/;
