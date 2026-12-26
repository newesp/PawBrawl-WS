import { getBrawlerConfig } from '@pawbrawl/core';
import type { MatchRankingEntry } from '@pawbrawl/protocol';

export interface ResultCallbacks {
  onPlayAgain(): void;
  onBackToLobby(): void;
}

export class ResultUI {
  readonly element: HTMLDivElement;
  private readonly titleEl: HTMLHeadingElement;
  private readonly tbody: HTMLTableSectionElement;

  constructor(callbacks: ResultCallbacks) {
    this.element = document.createElement('div');
    this.element.className = 'result-overlay hidden';

    const card = document.createElement('div');
    card.className = 'result-card';

    this.titleEl = document.createElement('h2');
    this.titleEl.className = 'result-title';

    const table = document.createElement('table');
    table.className = 'result-table';
    table.innerHTML = `
      <thead>
        <tr>
          <th>名次</th>
          <th>玩家</th>
          <th>角色</th>
          <th>擊殺</th>
          <th>傷害</th>
          <th>⚡</th>
        </tr>
      </thead>
    `;
    this.tbody = document.createElement('tbody');
    table.appendChild(this.tbody);

    const actions = document.createElement('div');
    actions.className = 'result-actions';
    const backBtn = document.createElement('button');
    backBtn.type = 'button';
    backBtn.className = 'btn-outline';
    backBtn.textContent = '返回大廳';
    backBtn.addEventListener('click', () => {
      callbacks.onBackToLobby();
    });

    const againBtn = document.createElement('button');
    againBtn.type = 'button';
    againBtn.className = 'btn-primary';
    againBtn.textContent = '再來一局';
    againBtn.addEventListener('click', () => {
      callbacks.onPlayAgain();
    });

    const tableWrap = document.createElement('div');
    tableWrap.className = 'result-table-wrap';
    tableWrap.appendChild(table);

    actions.append(backBtn, againBtn);
    card.append(this.titleEl, tableWrap, actions);
    this.element.appendChild(card);
  }

  show(rankings: readonly MatchRankingEntry[], localSlot: number): void {
    const mine = rankings.find((r) => r.slot === localSlot);
    this.titleEl.textContent =
      mine && mine.rank === 1 ? '🏆 勝利吃雞！' : `第 ${mine?.rank ?? '-'} 名`;

    this.tbody.innerHTML = '';
    for (const r of rankings) {
      const cfg = getBrawlerConfig(r.brawlerId);
      const tr = document.createElement('tr');
      if (r.slot === localSlot) {
        tr.className = 'is-self';
      }
      tr.innerHTML = `
        <td>#${r.rank}</td>
        <td>${r.nickname}${r.isBot ? ' (Bot)' : ''}</td>
        <td>${cfg.displayName}</td>
        <td>${r.kills}</td>
        <td>${r.damageDealt}</td>
        <td>${r.powerCubes}</td>
      `;
      this.tbody.appendChild(tr);
    }

    this.element.classList.remove('hidden');
  }

  hide(): void {
    this.element.classList.add('hidden');
  }
}
