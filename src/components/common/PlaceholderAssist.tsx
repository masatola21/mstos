import React, { useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import {
  findUnknownPlaceholders,
  PLACEHOLDER_DEFS,
  PLACEHOLDER_SAMPLE_VALUES,
  renderPlaceholders,
} from '../../utils/placeholders';

export const PlaceholderAssist: React.FC<{
  text: string;
  onInsert: (token: string) => void;
  showPreview?: boolean;
  compact?: boolean;
}> = ({ text, onInsert, showPreview = true, compact = false }) => {
  const [expanded, setExpanded] = useState(false);
  const unknown = findUnknownPlaceholders(text);

  return (
    <div className={compact ? 'mt-1.5 space-y-1.5' : 'mt-2 space-y-2'}>
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-purple-700 cursor-pointer transition"
      >
        <span>差し込み変数を使う</span>
        {expanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
      </button>

      {expanded && (
        <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {PLACEHOLDER_DEFS.map(({ key, enKey, description }) => (
              <button
                key={key}
                type="button"
                title={`${description}${enKey ? ` (互換: {${enKey}})` : ''}`}
                onClick={() => onInsert(`{${key}}`)}
                className="inline-flex items-center gap-0.5 rounded-md border border-slate-200 bg-white px-2 py-0.5 font-sans text-[11px] font-medium text-slate-700 hover:border-purple-300 hover:bg-purple-50 hover:text-purple-800 transition cursor-pointer whitespace-nowrap"
              >
                <span className="text-purple-600 font-bold">+</span>
                <span>{description}</span>
              </button>
            ))}
          </div>

          {showPreview && (
            <div className="rounded-lg border border-slate-200 bg-white p-2.5">
              <div className="flex items-center justify-between text-[10px] text-slate-500 mb-1">
                <span className="font-semibold text-slate-600">送信時イメージ</span>
                <span>宛先ごとに自動で置き換わります</span>
              </div>
              <p className="whitespace-pre-wrap text-xs text-slate-700 leading-relaxed">
                {renderPlaceholders(text, PLACEHOLDER_SAMPLE_VALUES) || '（文面は空です）'}
              </p>
            </div>
          )}
        </div>
      )}

      {unknown.length > 0 && (
        <p className="text-[11px] text-amber-700 font-medium">
          未定義の差し込みキーが含まれています（入力通りの文字がそのまま送信されます）
        </p>
      )}
    </div>
  );
};
