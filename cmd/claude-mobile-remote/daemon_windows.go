//go:build windows

package main

import (
	"os"
	"os/exec"
)

func configureDetachedProcess(_ *exec.Cmd) {}

func signalProcessTerm(pid int) error {
	if pid <= 0 {
		return nil
	}
	proc, err := os.FindProcess(pid)
	if err != nil {
		return err
	}
	return proc.Kill()
}

func processAlive(pid int) bool {
	if pid <= 0 {
		return false
	}
	_, err := os.FindProcess(pid)
	return err == nil
}
