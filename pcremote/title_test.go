package pcremote

import (
	"strings"
	"testing"
)

func TestSuggestTitle(t *testing.T) {
	for _, tc := range []struct {
		messages []TextMessage
		want     string
	}{
		{nil, "新会话"},
		{[]TextMessage{{Role: "user"}}, "附件与工具操作"},
		{[]TextMessage{{Role: "assistant", Text: "我可以帮你处理"}, {Role: "user", Text: "好的"}, {Role: "user", Text: "修复会话列表。请先检查布局"}}, "修复会话列表"},
		{[]TextMessage{{Role: "user", Text: strings.Repeat("字", 50)}}, strings.Repeat("字", 40)},
	} {
		if got := suggestTitle(HistoryPage{Messages: tc.messages}); got != tc.want {
			t.Errorf("got %q, want %q", got, tc.want)
		}
	}
}

type fixedTitle string

func (t fixedTitle) SummarizeSessionTitle(HistoryPage) string { return string(t) }
func TestHostTitleAndFallback(t *testing.T) {
	page := HistoryPage{Messages: []TextMessage{{Role: "user", Text: "请分析数据库索引"}}}
	if sessionTitle(fixedTitle("索引分析"), page) != "索引分析" || sessionTitle(fixedTitle(""), page) != "请分析数据库索引" || sessionTitle(fixedTitle("意外"), HistoryPage{}) != "新会话" {
		t.Fatal("unexpected title selection")
	}
}
