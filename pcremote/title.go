package pcremote

import "strings"

// SessionTitleHost optionally summarizes an authorized history page using its model.
type SessionTitleHost interface {
	SummarizeSessionTitle(HistoryPage) string
}

func sessionTitle(host any, page HistoryPage) string {
	if model, ok := host.(SessionTitleHost); ok && len(page.Messages) > 0 {
		if title := strings.TrimSpace(model.SummarizeSessionTitle(page)); title != "" {
			return title
		}
	}
	return suggestTitle(page)
}

// Prefer a user's topic over an assistant response or a short follow-up.
func suggestTitle(page HistoryPage) string {
	if len(page.Messages) == 0 {
		return "新会话"
	}
	fallback := ""
	for _, role := range []string{"user", "assistant"} {
		for _, message := range page.Messages {
			if message.Role != role {
				continue
			}
			text := strings.TrimSpace(message.Text)
			if end := strings.IndexAny(text, "。！？!?\n"); end > 0 {
				text = text[:end]
			}
			chars := []rune(strings.Join(strings.Fields(text), " "))
			if len(chars) == 0 {
				continue
			}
			title := string(chars[:min(len(chars), 40)])
			if len(chars) >= 5 {
				return title
			}
			if fallback == "" {
				fallback = title
			}
		}
	}
	if fallback != "" {
		return fallback
	}
	return "附件与工具操作"
}
