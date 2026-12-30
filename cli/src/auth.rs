//! Browser login: the frontend at `/auth/cli` sends a one-time code to a server on localhost,
//! which exchanges it for a token. The code can also be pasted.
use std::path::PathBuf;
use std::time::Duration;

use centaurus::error::Result;
use centaurus::{bail, eyre::ContextCompat};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::TcpListener;
use tokio::spawn;
use tokio::sync::oneshot;
use tokio::task::JoinHandle;
use tokio::time::sleep;
use tracing::debug;
use url::Url;

use crate::api::ApiClient;
use crate::config::Config;
use crate::prompt::{self, Field};
use crate::ui::Ui;

/// Port the frontend sends the CLI login code to (`http://localhost:16401?code=...`)
const CODE_SERVER_PORT: u16 = 16401;

pub fn ask_url() -> Result<Url> {
  let url: String = cliclack::input("URL of the Hibernation server")
    .placeholder("e.g. https://hibernation.example.com")
    .validate(|s: &String| Url::parse(s).map(|_| ()).map_err(|_| "Enter a valid URL"))
    .interact()?;
  Ok(Url::parse(&url)?)
}

/// Logs in through the browser, saves the token to the config and returns it.
pub async fn browser_login(
  ui: Ui,
  config: &mut Config,
  config_path: Option<PathBuf>,
) -> Result<String> {
  let url = config.app_url.clone();
  let login = url.join("auth/cli")?;
  ui.info(format!("Opening the browser to log in: {login}"));
  if opener::open(login.as_str()).is_err() {
    ui.warn("Failed to open the browser, open the URL yourself.");
  }

  let mut server = match TcpListener::bind(("0.0.0.0", CODE_SERVER_PORT)).await {
    Ok(listener) => CodeServer::new(listener, url.clone()),
    Err(e) => {
      ui.warn(format!(
        "Failed to wait for the browser ({e}), paste the code shown there."
      ));
      CodeServer::dummy()
    }
  };
  let field = Field::new(
    "Waiting for the browser, or paste the code shown there",
    "code",
  );
  let token = prompt::input(
    field,
    server.wait_for_code(),
    "Logged in through the browser",
    async |code| {
      ApiClient::request_token(url.clone(), &code)
        .await
        .map_err(|_| "Invalid code")
    },
  )
  .await;
  server.cleanup();
  let token = match token {
    Ok(token) => token,
    Err(e) if e.kind() == std::io::ErrorKind::Interrupted => {
      bail!("Login cancelled");
    }
    Err(e) => return Err(e.into()),
  };

  config.token = Some(token.clone());
  if config.save(config_path).await.is_err() {
    ui.warn("Failed to save the config");
  }
  Ok(token)
}

pub struct CodeServer {
  receiver: oneshot::Receiver<Option<String>>,
  task: JoinHandle<()>,
}

impl CodeServer {
  pub fn new(listener: TcpListener, app_url: Url) -> Self {
    let (sender, receiver) = oneshot::channel();

    let task = spawn(async {
      sender
        .send(
          code_server(listener, app_url)
            .await
            .map_err(|err| {
              debug!("Error in code server: {:?}", err);
              err
            })
            .ok(),
        )
        .unwrap_or_else(|_| debug!("Failed to send code result"));
    });

    Self { receiver, task }
  }

  pub fn dummy() -> Self {
    let (sender, receiver) = oneshot::channel();
    Self {
      receiver,
      task: spawn(async {
        sleep(Duration::from_hours(100000)).await;
        let _s = sender;
      }),
    }
  }

  pub fn cleanup(&self) {
    self.task.abort();
  }

  pub async fn wait_for_code(&mut self) -> Option<String> {
    (&mut self.receiver).await.ok().flatten()
  }
}

async fn code_server(listener: TcpListener, app_url: Url) -> Result<String> {
  let (mut stream, _) = listener.accept().await?;
  let (reader, mut writer) = stream.split();
  let mut reader = BufReader::new(reader);

  let mut request_line = String::new();
  reader.read_line(&mut request_line).await?;

  let token_result = match parse_code(&request_line) {
    Ok(code) => ApiClient::request_token(app_url, &code).await,
    Err(e) => Err(e),
  };

  let body = if token_result.is_ok() { "OK" } else { "Error" };
  let res_code = if token_result.is_ok() {
    "200 OK"
  } else {
    "400 Bad Request"
  };

  let response = format!(
    "HTTP/1.1 {}\r\n\
Content-Type: text/html; charset=utf-8\r\n\
Content-Length: {}\r\n\
Connection: close\r\n\
Access-Control-Allow-Origin: *\r\n\
\r\n\
{}",
    res_code,
    body.len(),
    body
  );

  writer.write_all(response.as_bytes()).await?;
  writer.flush().await?;

  let _ = stream.shutdown().await;

  sleep(Duration::from_millis(250)).await;

  token_result
}

/// Extract the `code` query parameter from an HTTP request line like `GET /?code=xyz HTTP/1.1`.
/// The method is not checked: a CORS preflight carrying the code is as good as the GET.
fn parse_code(request_line: &str) -> Result<String> {
  let path = request_line
    .split_whitespace()
    .nth(1)
    .context("Invalid request")?;

  let url = Url::parse("http://localhost")?.join(path)?;
  let code = url
    .query_pairs()
    .find(|(k, _)| k == "code")
    .map(|(_, v)| v.into_owned())
    .filter(|c| !c.is_empty())
    .context("Code not found in query parameters")?;

  Ok(code)
}

#[cfg(test)]
mod test {
  use std::time::Duration;

  use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
    time::timeout,
  };
  use url::Url;
  use wiremock::{
    Mock, MockServer, ResponseTemplate,
    matchers::{method, path, query_param},
  };

  use super::{CodeServer, parse_code};

  #[test]
  fn parse_code_cases() {
    for (line, code) in [
      ("GET /?code=abc HTTP/1.1\r\n", "abc"),
      ("GET /?code=abc HTTP/1.1", "abc"),
      ("GET /callback?user=x&code=abc HTTP/1.1\r\n", "abc"),
      ("GET /?code=a%20b%26c HTTP/1.1\r\n", "a b&c"),
      ("GET /?code=first&code=second HTTP/1.1\r\n", "first"),
      // A CORS preflight carries the code too
      ("OPTIONS /?code=abc HTTP/1.1\r\n", "abc"),
    ] {
      assert_eq!(parse_code(line).unwrap(), code, "{line:?}");
    }
    for line in [
      "",
      "GET",
      "GET / HTTP/1.1",
      "GET /?other=abc HTTP/1.1",
      "GET /?code= HTTP/1.1",
      "GET /?code HTTP/1.1",
      "\u{0}\u{1} garbage",
    ] {
      assert!(parse_code(line).is_err(), "{line:?}");
    }
  }

  async fn request(listener_addr: std::net::SocketAddr, request: &str) -> String {
    let mut stream = TcpStream::connect(listener_addr).await.unwrap();
    stream.write_all(request.as_bytes()).await.unwrap();
    let mut res = String::new();
    stream.read_to_string(&mut res).await.unwrap();
    res
  }

  async fn server(app: &MockServer) -> (CodeServer, std::net::SocketAddr) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    (
      CodeServer::new(listener, Url::parse(&app.uri()).unwrap()),
      addr,
    )
  }

  #[tokio::test]
  async fn code_server_exchanges_code_for_token() {
    let app = MockServer::start().await;
    Mock::given(method("PUT"))
      .and(path("/api/cli"))
      .and(query_param("code", "abc"))
      .respond_with(ResponseTemplate::new(200).set_body_string("tok"))
      .expect(1)
      .mount(&app)
      .await;

    let (mut server, addr) = server(&app).await;
    let res = request(addr, "GET /?code=abc HTTP/1.1\r\nHost: localhost\r\n\r\n").await;
    assert!(res.starts_with("HTTP/1.1 200 OK\r\n"), "{res}");
    assert!(res.contains("Access-Control-Allow-Origin: *\r\n"));
    assert!(res.ends_with("\r\n\r\nOK"));
    assert_eq!(server.wait_for_code().await.as_deref(), Some("tok"));
  }

  #[tokio::test]
  async fn code_server_rejects_bad_requests() {
    let app = MockServer::start().await;
    for req in [
      "GET / HTTP/1.1\r\n\r\n",
      "GET /?code=unknown HTTP/1.1\r\n\r\n",
    ] {
      let (mut server, addr) = server(&app).await;
      let res = request(addr, req).await;
      assert!(res.starts_with("HTTP/1.1 400 Bad Request\r\n"), "{res}");
      assert!(res.ends_with("\r\n\r\nError"));
      assert_eq!(server.wait_for_code().await, None);
    }
  }

  #[tokio::test]
  async fn dummy_server_never_yields_until_cleanup() {
    let mut server = CodeServer::dummy();
    assert!(
      timeout(Duration::from_millis(50), server.wait_for_code())
        .await
        .is_err()
    );
    server.cleanup();
    assert_eq!(server.wait_for_code().await, None);
  }
}
