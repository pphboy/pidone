import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, MessageSquareText } from "lucide-react";
import type { Message, Question } from "../../shared/contracts";
import { api, ApiError } from "../api";
import { useUI } from "../state";
import { Button, cn } from "./ui";

type AnswerValue = { optionIds: string[]; text: string };

export function UserQuestion({
  message,
  question,
  answer,
  pending,
  senderName,
  onError,
}: {
  message: Message;
  question: Question;
  answer?: Message;
  pending: boolean;
  senderName: string;
  onError(value: string, code?: string): void;
}) {
  const query = useQueryClient(),
    ui = useUI(),
    key = `${message.sessionId}:${message.id}`,
    draft = ui.questionDrafts[key] ?? { optionIds: [], text: "" },
    options = question.options ?? [],
    kind = question.kind,
    answered = !!answer,
    submit = useMutation({
      mutationFn: (value: AnswerValue) =>
        api(`/api/sessions/${message.sessionId}/answers`, {
          questionId: message.id,
          optionIds: value.optionIds,
          text: value.text,
        }),
      onSuccess: (_result, value) => {
        void value;
        ui.clearQuestionDraft(key);
        onError("");
        void query.invalidateQueries({
          queryKey: ["messages", message.sessionId],
        });
        void query.invalidateQueries({ queryKey: ["snapshot"] });
      },
      onError: (error) => {
        const known = error instanceof ApiError && error.status < 500;
        onError(
          known
            ? error.message
            : "发送状态未确认，请先核对会话记录，再决定是否重发。",
          error instanceof ApiError ? error.code : undefined,
        );
        // An ambiguous result is reconciled by reading the stored history; the
        // accepted answer is never replayed automatically.
        void query.invalidateQueries({
          queryKey: ["messages", message.sessionId],
        });
        void query.invalidateQueries({ queryKey: ["snapshot"] });
      },
    });
  const active = pending && !answered,
    busy = submit.isPending,
    hasAnswer = !!draft.text.trim() || draft.optionIds.length > 0,
    valid = kind === "text" ? !!draft.text.trim() : hasAnswer,
    choose = (id: string) => {
      if (!active || busy) return;
      if (kind === "single")
        ui.questionDraft(key, {
          optionIds: draft.optionIds.includes(id) ? [] : [id],
        });
      else
        ui.questionDraft(key, {
          optionIds: draft.optionIds.includes(id)
            ? draft.optionIds.filter((value) => value !== id)
            : [...draft.optionIds, id],
        });
    },
    send = (value: AnswerValue) => {
      if (!active || busy) return;
      onError("");
      submit.mutate(value);
    },
    sendDraft = () => {
      if (valid) send({ optionIds: draft.optionIds, text: draft.text });
    };
  if (!active) {
    return (
      <div
        className={cn("question-card", answered ? "answered" : "inactive")}
        aria-label={answered ? "已回答的问题" : "已更新的问题"}
        data-question-id={message.id}
      >
        <div className="question-body">
          <span className="answered-icon" aria-hidden="true">
            {answered ? <Check size={13} /> : <MessageSquareText size={13} />}
          </span>
          <div>
            <div className="question-title">{message.content}</div>
            <div className="answered-summary">
              {answered
                ? `已回答，回复已发送给 ${senderName}`
                : "问题已更新，不能再提交"}
            </div>
          </div>
        </div>
      </div>
    );
  }
  const answerField =
    kind === "text" ? (
      <div className="answer-field">
        <label className="sr-only" htmlFor={`question-${message.id}`}>
          你的回答
        </label>
        <textarea
          id={`question-${message.id}`}
          rows={3}
          value={draft.text}
          placeholder="输入你的回答"
          onChange={(event) =>
            ui.questionDraft(key, { text: event.target.value })
          }
          onKeyDown={(event) => {
            if (
              (event.ctrlKey || event.metaKey) &&
              event.key === "Enter" &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault();
              sendDraft();
            }
          }}
        />
      </div>
    ) : (
      <>
        <div className="choices">
          {options.map((option) => {
            const checked = draft.optionIds.includes(option.id);
            return (
              <label className="choice" key={option.id}>
                <input
                  type={kind === "multi" ? "checkbox" : "radio"}
                  name={`question-${message.id}`}
                  value={option.id}
                  checked={checked}
                  onChange={() => choose(option.id)}
                />
                <span className="choice-content">
                  <span className="choice-title">
                    {option.label}
                    {option.recommended && (
                      <span className="recommend">推荐</span>
                    )}
                  </span>
                  {option.description && (
                    <span className="choice-description">
                      {option.description}
                    </span>
                  )}
                </span>
              </label>
            );
          })}
        </div>
        <div className="supplement">
          <MessageSquareText size={13} aria-hidden="true" />
          <label className="sr-only" htmlFor={`question-${message.id}`}>
            补充说明或文字回答
          </label>
          <textarea
            id={`question-${message.id}`}
            rows={1}
            value={draft.text}
            placeholder="补充说明，或直接输入你的回答"
            onChange={(event) =>
              ui.questionDraft(key, { text: event.target.value })
            }
            onKeyDown={(event) => {
              if (
                (event.ctrlKey || event.metaKey) &&
                event.key === "Enter" &&
                !event.nativeEvent.isComposing
              ) {
                event.preventDefault();
                sendDraft();
              }
            }}
          />
        </div>
      </>
    );
  const directActions = kind === "confirm" || kind === "action";
  return (
    <div
      className="question-card"
      aria-label="待回答的问题"
      data-question-id={message.id}
    >
      <div className="question-body">
        <fieldset>
          <legend className="question-title">{message.content}</legend>
          {question.description && (
            <p className="question-hint">{question.description}</p>
          )}
          {!directActions && answerField}
        </fieldset>
      </div>
      <div className={cn("question-footer", directActions && "action-footer")}>
        <span className="selection-hint">
          {directActions
            ? `回复给 ${senderName}`
            : draft.optionIds.length
              ? `已选 ${draft.optionIds.length} 项，发送给 ${senderName}`
              : draft.text.trim()
                ? "文字回答已就绪"
                : `发送给 ${senderName}`}
        </span>
        {directActions ? (
          <div className="action-group">
            {/* Harness convention: first option confirms, second declines.
                Show the decline first so the confirming action stays rightmost. */}
            {(kind === "confirm" ? [...options].reverse() : options).map(
              (option, index, ordered) => (
                <Button
                  key={option.id}
                  type="button"
                  size="default"
                  className="question-action"
                  variant={
                    index === (kind === "confirm" ? ordered.length - 1 : 0)
                      ? "primary"
                      : "outline"
                  }
                  disabled={busy}
                  onClick={() =>
                    send({ optionIds: [option.id], text: "" })
                  }
                >
                  {option.label}
                </Button>
              ),
            )}
          </div>
        ) : (
          <Button
            type="button"
            size="default"
            className="question-action"
            variant="primary"
            disabled={!valid || busy}
            onClick={sendDraft}
          >
            确认发送
          </Button>
        )}
      </div>
    </div>
  );
}
