import { useEffect, useState } from "react";
import { ApiError, api } from "../api";
import { CasePicture } from "../components/CasePicture";

type Data = Awaited<ReturnType<typeof api.algs>>;

const CFOP = ["F2L", "OLL", "PLL"];
const FALLBACK_TEXT: Record<string, string> = {
  F2L: "把一组角块和棱块插入右前槽位；左侧槽位会自动使用镜像公式。",
  OLL: "把整个顶面变成同一种颜色。",
  PLL: "把最后一层的块归位。",
};
const ALL = "全部";
const BIG = 60; // sets with more cases than this open on their first group

const GROUP_ZH: Record<string, string> = {
  "Both pieces in the top layer": "两块都在顶层",
  "Both pieces in the slot": "两块都在槽内",
  "Corner in top, edge in slot": "角块在顶层、棱块在槽内",
  "Corner in slot, edge in top": "角块在槽内、棱块在顶层",
  "O (corners oriented)": "O 型（角块朝向已对）",
  "Dot": "点形",
  "Square": "方块形",
  "Square Shape": "方块形",
  "Small lightning": "小闪电形",
  "Small Lightning Bolt": "小闪电形",
  "Big lightning": "大闪电形",
  "Big Lightning Bolt": "大闪电形",
  "Fish": "小鱼形",
  "Fish Shape": "小鱼形",
  "Knight move": "马步形",
  "Knight Move Shape": "马步形",
  "Cross": "十字形",
  "Corners oriented": "角块朝向已对",
  "Corners Oriented": "角块朝向已对",
  "Awkward": "别扭形",
  "Awkward Shape": "别扭形",
  "C shape": "C 形",
  "C Shape": "C 形",
  "I shape": "I 形",
  "I Shape": "I 形",
  "L shape": "L 形",
  "P shape": "P 形",
  "P Shape": "P 形",
  "Small L Shape": "小 L 形",
  "T shape": "T 形",
  "T Shape": "T 形",
  "W shape": "W 形",
  "W Shape": "W 形",
  "Edges oriented (OCLL)": "棱块朝向已对（OCLL）",
  "Edges oriented (WV)": "棱块朝向已对（WV）",
  "Adjacent corner swap": "相邻角块交换",
  "Adjacent Corner Swap": "相邻角块交换",
  "Diagonal corner swap": "对角交换",
  "Diagonal Corner Swap": "对角交换",
  "Corners only": "仅角块",
  "Edges only": "仅棱块",
  "Edges Only": "仅棱块",
  "G perms": "G-perm 系列",
  "2 corners twisted": "2 个角块扭转",
  "3 corners twisted": "3 个角块扭转",
  "4 corners twisted": "4 个角块扭转",
};

function groupLabel(g: string) {
  if (GROUP_ZH[g]) return GROUP_ZH[g];
  if (g.startsWith("Flipped ")) return `翻面：${g.slice(8)}`;
  return g;
}

/** 把常见英文情况名换成中文，其余标准术语（Sune、T-perm、OLL 编号等）保留。 */
function caseLabel(name: string) {
  return name
    .replace(/Both pieces in the top layer/g, "两块都在顶层")
    .replace(/Corner in top, edge in slot/g, "角块在顶层、棱块在槽内")
    .replace(/Corner in slot, edge in top/g, "角块在槽内、棱块在顶层")
    .replace(/Both pieces in the slot/g, "两块都在槽内")
    .replace(/^Dot (\d+)$/g, "点形 $1");
}

export function AlgorithmsPage() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [set, setSet] = useState("PLL");
  const [group, setGroup] = useState(ALL);

  useEffect(() => {
    api.algs().then(setData, (e: ApiError) => setError(e.errors.join(" ")));
  }, []);

  if (error) return <p className="errors" role="alert">{error}</p>;
  if (!data) return <p className="note">正在加载公式…</p>;

  const order = data.order ?? CFOP;
  const cases = data.sets[set] ?? [];
  const groups = [...new Set(cases.map((c) => c.group))];
  const shown = group === ALL ? cases : cases.filter((c) => c.group === group);
  const shownGroups = group === ALL ? groups : [group];
  const info = data.info?.[set];
  const fromSupabase = order.filter((s) => data.origin?.[s] && data.origin[s] !== "files");
  const fromFiles = order.filter((s) => data.origin?.[s] === "files");

  const pickSet = (s: string) => {
    setSet(s);
    const n = data.sets[s]?.length ?? 0;
    const first = data.sets[s]?.[0]?.group;
    setGroup(n > BIG && first ? first : ALL);
  };

  return (
    <div className="algs">
      <h1>公式库</h1>
      <p className="lede">
        求解器使用 F2L、OLL 和 PLL，并且能从公式本身识别每种情况；其他公式集放在这里供浏览和学习。{" "}
        {fromSupabase.length > 0 ? (
          <>
            {fromSupabase.join("、")} 来自你的 Cube Cam Supabase 项目
            {order.some((s) => data.origin?.[s] === "cache") ? "（连不上 Supabase，显示的是上次缓存的副本）" : ""}；
            可以在那边的 <code>algorithms</code> 表中修改。{" "}
            {fromFiles.length > 0 && (
              <>
                {fromFiles.join("、")} 来自 <code>backend/cubecam/algs/data/</code> 里的文件。{" "}
              </>
            )}
            修改后请重启服务器。
          </>
        ) : (
          <>
            想使用自己的公式，请编辑 <code>backend/cubecam/algs/data/</code> 里的文件并重启服务器。
          </>
        )}
      </p>
      <div className="tabs is-hot" role="tablist" aria-label="公式集">
        {order.map((s) => (
          <button key={s} role="tab" className="tab" aria-selected={set === s} onClick={() => pickSet(s)}>
            {data.info?.[s]?.title ?? s} <span className="tab-count">{data.sets[s]?.length ?? 0}</span>
          </button>
        ))}
      </div>
      <p className="summary">
        {info?.text ?? FALLBACK_TEXT[set]}
        {info && !info.solver && " 由搜索找出并在虚拟魔方上验证过；排在最前面的是最顺手的公式。"}
      </p>
      <p className="note">
        每张图都是执行公式前的魔方状态，按黄顶绿前摆放。灰色贴纸表示颜色不限。
        {set === "PLL" && "箭头表示块的移动方向。"}
        如果公式要从图中以外的角度开始，括号里的转动（例如 (U2)）会先做。
      </p>

      {groups.length > 1 && (
        <div className="tabs is-small" role="tablist" aria-label="分组">
          {[ALL, ...groups].map((g) => (
            <button key={g} role="tab" className="tab" aria-selected={group === g} onClick={() => setGroup(g)}>
              {g === ALL ? ALL : groupLabel(g)}{" "}
              <span className="tab-count">{g === ALL ? cases.length : cases.filter((c) => c.group === g).length}</span>
            </button>
          ))}
        </div>
      )}

      {shownGroups.map((g) => (
        <section key={g} className="alg-group">
          <h2>{groupLabel(g)}</h2>
          <table className="alg-table">
            <thead>
              <tr>
                <th scope="col">情况</th>
                <th scope="col">公式</th>
              </tr>
            </thead>
            <tbody>
              {shown
                .filter((c) => c.group === g)
                .map((c) => (
                  <tr key={c.id}>
                    <th scope="row">
                      <div className="alg-case">
                        {c.picture && <CasePicture set={set} picture={c.picture} label={c.id} />}
                        <div>
                          {c.id}
                          {c.name && c.name !== c.id && !c.name.includes("#") && <span className="alg-name">{caseLabel(c.name)}</span>}
                          {c.source === "generated" && CFOP.includes(set) && <span className="alg-tag">搜索生成</span>}
                        </div>
                      </div>
                    </th>
                    <td>
                      {(c.lines ?? c.algs.map((a) => ({ turn: "", moves: a }))).map((l, i) => (
                        <div key={i} className={`moves${i === c.preferred ? "" : " is-alt"}`}>
                          {l.turn && `(${l.turn}) `}
                          {l.moves}
                        </div>
                      ))}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </section>
      ))}
    </div>
  );
}
