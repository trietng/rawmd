package main

import (
	"embed"
	"log"
	"strings"

	"github.com/wailsapp/wails/v3/pkg/application"
	appservice "rawmd/internal/app"
	"rawmd/internal/config"
	"rawmd/internal/httpbridge"
	"rawmd/internal/offlinefs"
	"rawmd/internal/vault"
)

//go:embed all:frontend/dist
var assets embed.FS

//go:embed VERSION
var embeddedVersion string

// appVersion may be overridden at build time via -ldflags "-X main.appVersion=1.2.3".
var appVersion string

func resolveAppVersion() string {
	if v := strings.TrimPrefix(strings.TrimSpace(appVersion), "v"); v != "" {
		return v
	}
	return strings.TrimSpace(embeddedVersion)
}

func init() {
	application.RegisterEvent[offlinefs.FileChangeEvent](offlinefs.FileChangeEventName)
}

func main() {
	offlineSvc := offlinefs.NewServiceWithHooks(
		func(title, initialDir string) (string, error) {
			app := application.Get()
			if app == nil {
				return "", nil
			}
			dialog := app.Dialog.OpenFile().
				SetTitle(title).
				CanChooseDirectories(true).
				CanChooseFiles(false).
				CanCreateDirectories(true)
			if initialDir != "" {
				dialog.SetDirectory(initialDir)
			}
			return dialog.PromptForSingleSelection()
		},
		func(ev offlinefs.FileChangeEvent) {
			if app := application.Get(); app != nil {
				app.Event.Emit(offlinefs.FileChangeEventName, ev)
			}
		},
	)

	app := application.New(application.Options{
		Name:        "rawmd",
		Description: "Code-editor-style Markdown and HTML studio for writers",
		Services: []application.Service{
			application.NewService(appservice.NewService(resolveAppVersion())),
			application.NewService(config.NewService()),
			application.NewService(httpbridge.NewService()),
			application.NewService(offlineSvc),
			application.NewService(vault.NewService()),
		},
		Assets: application.AssetOptions{
			Handler: application.AssetFileServerFS(assets),
		},
		Mac: application.MacOptions{
			ApplicationShouldTerminateAfterLastWindowClosed: true,
		},
	})

	app.Window.NewWithOptions(application.WebviewWindowOptions{
		Title:            "rawmd",
		Width:            1280,
		Height:           800,
		MinWidth:         800,
		MinHeight:        540,
		BackgroundColour: application.NewRGB(15, 17, 23),
		Mac: application.MacWindow{
			InvisibleTitleBarHeight: 40,
			Backdrop:                application.MacBackdropTranslucent,
			TitleBar:                application.MacTitleBarHiddenInset,
		},
		URL: "/",
	})

	if err := app.Run(); err != nil {
		log.Fatal(err)
	}
}
