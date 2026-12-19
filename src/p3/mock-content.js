// SPDX-License-Identifier: Apache-2.0

/**
 * Generates realistic informatics / algorithm problem HTML content
 * for P3 long-page scrolling, split-screen reflow, and highlighter readability tests.
 */
export function buildProblemArticleHtml(problemId = "1001", options = {}) {
  const { longPage = false, tab = "statement" } = options;

  const titles = {
    "1001": "P1001 · 线段树区间加与历史最大值查询",
    "1002": "P1002 · 最短路计数与边权松弛证明"
  };
  const title = titles[problemId] || `P${problemId} · 算法竞赛例题`;

  const codeSample = `#include <bits/stdc++.h>
using namespace std;

struct Node {
  long long sum, maxv, histMax, addTag, histAdd;
};

void pushUp(vector<Node>& tr, int u) {
  tr[u].sum = tr[u << 1].sum + tr[u << 1 | 1].sum;
  tr[u].maxv = max(tr[u << 1].maxv, tr[u << 1 | 1].maxv);
  tr[u].histMax = max(tr[u << 1].histMax, tr[u << 1 | 1].histMax);
}

void applyTag(Node& node, int len, long long add, long long hAdd) {
  node.histMax = max(node.histMax, node.maxv + hAdd);
  node.histAdd = max(node.histAdd, node.addTag + hAdd);
  node.maxv += add;
  node.addTag += add;
  node.sum += add * len;
}`;

  const sections = [];
  sections.push(`
    <header class="mock-header" data-anchor-id="header-${problemId}">
      <div class="mock-badge">Suanxin OJ · ${problemId} · ${tab === "code" ? "参考代码视图" : "题面视图"}</div>
      <h2>${title}</h2>
      <p class="mock-meta">时间限制：1.0s &nbsp;|&nbsp; 空间限制：256MB &nbsp;|&nbsp; 难度：普及+/提高</p>
    </header>
  `);

  sections.push(`
    <section class="mock-section" data-anchor-id="desc-${problemId}">
      <h3>一、题目描述</h3>
      <p data-anchor-id="p-desc-1">给定一个长度为 <strong>N</strong>（1 &le; N &le; 2&times;10<sup>5</sup>）的整数序列 A<sub>1</sub>, A<sub>2</sub>, &hellip;, A<sub>N</sub>，以及 <strong>Q</strong> 次在线操作。每次操作可能是区间加法、区间查询当前最大值，或区间查询历史最大值。请在每次查询时输出准确答案。</p>
      <p data-anchor-id="p-desc-2">注意：本题强制在线，部分关键条件隐藏在边界数据中，上课时请重点圈画 <strong>历史懒标记下传顺序</strong> 与 <strong>负数区间加对历史最大值的非单调影响</strong>。</p>
      <div class="mock-formula" data-anchor-id="formula-1">
        状态转移定义：histMax' = max(histMax, curMax + histAddTag)，且下传时必须先更新 histAddTag 再累加 curAddTag。
      </div>
    </section>
  `);

  sections.push(`
    <section class="mock-section" data-anchor-id="sample-${problemId}">
      <h3>二、样例与数据范围</h3>
      <table class="mock-table" data-anchor-id="table-1">
        <thead>
          <tr><th>测试点编号</th><th>N 规模</th><th>Q 规模</th><th>特殊性质</th></tr>
        </thead>
        <tbody>
          <tr><td>1 ~ 4</td><td>&le; 1,000</td><td>&le; 1,000</td><td>暴力模拟可过</td></tr>
          <tr><td>5 ~ 10</td><td>&le; 50,000</td><td>&le; 50,000</td><td>仅有正数区间加</td></tr>
          <tr><td>11 ~ 20</td><td>&le; 200,000</td><td>&le; 200,000</td><td>含负数区间加与混合查询</td></tr>
        </tbody>
      </table>
      <pre class="mock-code" data-anchor-id="code-1"><code>${escapeHtml(codeSample)}</code></pre>
    </section>
  `);

  if (longPage) {
    // Generate enough rich teaching sections so total height comfortably exceeds 12,500px
    for (let idx = 3; idx <= 38; idx++) {
      sections.push(`
        <section class="mock-section" data-anchor-id="sec-${idx}">
          <h3>第 ${idx} 节 · 课堂推导与反例分析（段落 #${idx}）</h3>
          <p data-anchor-id="p-long-${idx}-a">假设我们在节点 u 上先后收到两次修改：第一次区间加 +5，第二次区间加 -8。如果只维护单一懒标记 addTag = -3，则会丢失中间峰值 +5，导致子节点历史最大值偏小。</p>
          <p data-anchor-id="p-long-${idx}-b">因此在合并父节点标记 (a<sub>p</sub>, h<sub>p</sub>) 到子节点 (a<sub>c</sub>, h<sub>c</sub>) 时，正确合成公式为：h<sub>c</sub>' = max(h<sub>c</sub>, a<sub>c</sub> + h<sub>p</sub>)，a<sub>c</sub>' = a<sub>c</sub> + a<sub>p</sub>。</p>
          <pre class="mock-code" data-anchor-id="code-long-${idx}"><code>// Section ${idx} pushDown check
void pushDown(int u, int l, int r) {
  int mid = (l + r) >> 1;
  applyTag(tr[u << 1], mid - l + 1, tr[u].addTag, tr[u].histAdd);
  applyTag(tr[u << 1 | 1], r - mid, tr[u].addTag, tr[u].histAdd);
  tr[u].addTag = 0;
  tr[u].histAdd = 0;
}</code></pre>
        </section>
      `);
    }
  } else {
    sections.push(`
      <section class="mock-section" data-anchor-id="hint-${problemId}" id="hint">
        <h3>三、课堂思路提示（#hint 锚点区）</h3>
        <p data-anchor-id="p-hint-1">可以把每个节点的历史标记看作一段折线函数的前缀最大值：新到来的父节点历史峰值总是叠加在子节点当前的累计偏移量之上。</p>
        <p data-anchor-id="p-hint-2">尝试用荧光笔分别划过上方浅色题面段落与深色 C++ 代码块，观察文字对比度与同一笔重叠涂抹时的均匀度。</p>
      </section>
    `);
  }

  return `<article class="mock-article">${sections.join("\n")}</article>`;
}

function escapeHtml(str) {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}
