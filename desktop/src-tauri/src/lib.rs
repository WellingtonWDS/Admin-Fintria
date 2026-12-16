// Fintria Tempo — parte nativa do aplicativo.
// Uma só janela, sem bordas e sempre por cima, no canto de baixo à direita da área de trabalho
// (logo acima da barra de tarefas). Ela muda de tamanho conforme o modo:
//   barra      — empresa, tarefa e tempo correndo;
//   recolhida  — só o tempo;
//   painel     — login, lista de empresas e tarefas, configurações.
// Aqui ficam o que o navegador da janela não faz sozinho: ícone na bandeja, atalhos globais,
// chave do aparelho no cofre do sistema (Gerenciador de Credenciais do Windows), tempo sem uso
// do teclado e do mouse e o título da janela ativa (só se a pessoa ativar; nada é enviado).
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

const SERVICO: &str = "br.com.fintria.tempo";
const CONTA: &str = "chave-do-aparelho";

fn entrada() -> Result<keyring::Entry, String> {
    keyring::Entry::new(SERVICO, CONTA).map_err(|e| e.to_string())
}

#[tauri::command]
fn chave_ler() -> Result<Option<String>, String> {
    match entrada()?.get_password() {
        Ok(v) => Ok(Some(v)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
fn chave_guardar(valor: String) -> Result<(), String> {
    if !valor.starts_with("fad_") || valor.len() > 100 {
        return Err("Chave inválida.".into());
    }
    entrada()?.set_password(&valor).map_err(|e| e.to_string())
}

#[tauri::command]
fn chave_apagar() -> Result<(), String> {
    match entrada()?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

// Segundos desde o último uso do teclado ou do mouse.
#[tauri::command]
fn ocioso() -> u64 {
    user_idle::UserIdle::get_time().map(|t| t.as_seconds()).unwrap_or(0)
}

// Título da janela em uso (para sugerir a empresa). Analisado só no próprio computador.
#[tauri::command]
fn janela_ativa() -> Option<String> {
    active_win_pos_rs::get_active_window().ok().map(|w| w.title).filter(|t| !t.is_empty())
}

// Nome do computador (para reconhecer o aparelho em Minha conta).
#[tauri::command]
fn nome_computador() -> String {
    std::env::var("COMPUTERNAME").or_else(|_| std::env::var("HOSTNAME")).unwrap_or_default().chars().take(80).collect()
}

// Tamanho e posição da janela: canto de baixo à direita da área útil do monitor.
#[tauri::command]
fn modo(window: WebviewWindow, modo: String) -> Result<(), String> {
    let (w, h) = match modo.as_str() {
        "painel" => (380.0, 560.0),
        "recolhida" => (132.0, 36.0),
        _ => (340.0, 44.0),
    };
    let monitor = window
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| window.primary_monitor().ok().flatten())
        .ok_or("Monitor não encontrado.")?;
    let escala = monitor.scale_factor();
    let area = monitor.work_area();
    let (pw, ph, margem) = ((w * escala) as i32, (h * escala) as i32, (8.0 * escala) as i32);
    let x = area.position.x + area.size.width as i32 - pw - margem;
    let y = area.position.y + area.size.height as i32 - ph - margem;
    window.set_size(tauri::LogicalSize::new(w, h)).map_err(|e| e.to_string())?;
    window.set_position(tauri::PhysicalPosition::new(x, y)).map_err(|e| e.to_string())?;
    window.show().map_err(|e| e.to_string())?;
    if modo == "painel" {
        let _ = window.set_focus();
    }
    Ok(())
}

#[tauri::command]
fn esconder(window: WebviewWindow) {
    let _ = window.hide();
}

// Texto do ícone da bandeja e do item "Pausar/Retomar".
#[tauri::command]
fn bandeja(app: AppHandle, dica: String, pausa: String) {
    if let Some(t) = app.tray_by_id("principal") {
        let _ = t.set_tooltip(Some(dica));
    }
    if let Some(item) = app.try_state::<ItemPausa>() {
        let _ = item.0.set_text(if pausa.is_empty() { "Pausar ou retomar" } else { pausa.as_str() });
    }
}

#[tauri::command]
fn sair(app: AppHandle) {
    app.exit(0);
}

struct ItemPausa(MenuItem<tauri::Wry>);

fn avisar(app: &AppHandle, acao: &str) {
    if let Some(w) = app.get_webview_window("barra") {
        let _ = w.show();
    }
    let _ = app.emit("acao", acao);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let painel = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyT);
    let pausa = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyP);

    tauri::Builder::default()
        // Abrir de novo (atalho do menu Iniciar) só mostra o painel do que já está aberto.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| avisar(app, "painel")))
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_autostart::init(tauri_plugin_autostart::MacosLauncher::LaunchAgent, Some(vec!["--inicio"])))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(move |app, atalho, evento| {
                    if evento.state() != ShortcutState::Pressed {
                        return;
                    }
                    if atalho == &painel {
                        avisar(app, "painel");
                    } else if atalho == &pausa {
                        avisar(app, "pausa");
                    }
                })
                .build(),
        )
        .invoke_handler(tauri::generate_handler![nome_computador, chave_ler, chave_guardar, chave_apagar, ocioso, janela_ativa, modo, esconder, bandeja, sair])
        .setup(move |app| {
            // Atalhos: Ctrl+Alt+T abre o painel; Ctrl+Alt+P pausa ou retoma. Se outro programa já
            // usa a combinação, o aplicativo segue sem ela.
            let _ = app.global_shortcut().register(painel);
            let _ = app.global_shortcut().register(pausa);

            let abrir = MenuItem::with_id(app, "painel", "Abrir o painel (Ctrl+Alt+T)", true, None::<&str>)?;
            let item_pausa = MenuItem::with_id(app, "pausa", "Pausar ou retomar (Ctrl+Alt+P)", true, None::<&str>)?;
            let parar = MenuItem::with_id(app, "parar", "Parar o cronômetro", true, None::<&str>)?;
            let fechar = MenuItem::with_id(app, "fechar-dia", "Fechar o dia (abre no navegador)", true, None::<&str>)?;
            let barra = MenuItem::with_id(app, "barra", "Mostrar ou esconder a barra", true, None::<&str>)?;
            let sair_item = MenuItem::with_id(app, "sair", "Sair", true, None::<&str>)?;
            let sep = PredefinedMenuItem::separator(app)?;
            let sep2 = PredefinedMenuItem::separator(app)?;
            let menu = Menu::with_items(app, &[&abrir, &item_pausa, &parar, &sep, &fechar, &barra, &sep2, &sair_item])?;
            app.manage(ItemPausa(item_pausa));

            TrayIconBuilder::with_id("principal")
                .icon(app.default_window_icon().cloned().ok_or("Ícone não encontrado")?)
                .tooltip("Fintria Tempo")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, evento| match evento.id().as_ref() {
                    "sair" => app.exit(0),
                    "barra" => {
                        if let Some(w) = app.get_webview_window("barra") {
                            if w.is_visible().unwrap_or(false) {
                                let _ = w.hide();
                            } else {
                                avisar(app, "barra");
                            }
                        }
                    }
                    outro => avisar(app, outro),
                })
                .on_tray_icon_event(|icone, evento| {
                    if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = evento {
                        avisar(icone.app_handle(), "painel");
                    }
                })
                .build(app)?;
            Ok(())
        })
        .on_window_event(|janela, evento| {
            // Alt+F4 esconde; o aplicativo continua na bandeja.
            if let tauri::WindowEvent::CloseRequested { api, .. } = evento {
                api.prevent_close();
                let _ = janela.hide();
            }
        })
        .run(tauri::generate_context!())
        .expect("não foi possível iniciar o Fintria Tempo");
}
