Follows README version 0.6

# Stashpad

**İyi işler hatırlanmaya değer.**

**Her yapay zekâ kodlama ajanı için yerel bellek: kaynakları belirtilmiş düz Markdown notları, inceleme kuyruğu ve arama sunan bir MCP sunucusu ve komut satırı aracı.**

Claude Code, Codex, OpenCode, Cursor, VS Code, Gemini CLI ve diğer tüm MCP istemcileriyle çalışır. MCP kullanmadan, düz komutlarla ve bir `AGENTS.md` bloğuyla da kullanılabilir. Model, bulut veya bağımlılık gerektirmez; Node 20 veya üzeri yeterlidir.

## Hızlı başlangıç

```bash
npm install -g stashpad
stashpad setup                  # prints the MCP settings for your agent app (generic, claude-code, vscode, codex, opencode, gemini, cline)
stashpad doctor --client        # starts the server the way your agent app does and checks it answers
```

Beklenen çıktı: `client start: the server answered with 10 tools in ... ms` (sunucu ... ms içinde 10 araçla yanıt verdi) ve `Nothing is broken.` (her şey yolunda).

Claude Code kullanıyorsanız aşağıdaki kancaları da ekleyen eklentiyi kurabilirsiniz: önce `/plugin marketplace add laaielichter/stashpad`, ardından `/plugin install stashpad@stashpad`. [ReversePort eklenti mağazasında](../README.md#sister-tools) ise `stashpad@reverseport` adını kullanın.

## Neden Stashpad?

- **Ajanınız bağlam sıkıştırıldıktan sonra bilgileri unutmaz.** Sabitlenmiş kurallar ve en son devir notu, her oturumun başında ve `/compact` komutunun hemen ardından geri gelir.
- **Belirlediğiniz kurallar ajanın önünde kalır.** `stashpad pin`, önemli birkaç kuralı her özette tutar. Her isteme yalnızca onunla açıkça eşleşen anılar eklenir; aynı anı bir oturumda bir kez gösterilir.
- **Kod değiştiğinde bunu fark eden bellek.** Bir anıyı ilgili dosyalara bağladığınızda recall, dosya değişmişse `changed since saved` (kaydedildikten sonra değişti) bilgisini gösterir, yeniden adlandırılan dosyayı izler ve dosyaları silinmiş anıyı atlar. `stashpad verify`, her anıyı kodla (dosyalar, betikler, paketler, sürümler) ve daha yeni anılarla karşılaştırıp bir değerlendirme ve güven puanı verir. Kararlar, neden alındıkları ve hangi seçeneğin elendiği bilgisiyle saklanır (`stashpad decide`).
- **Sizden habersiz hiçbir şey belleğe girmez.** Ajanlardan, araçlardan ve web'den gelen notlar insan incelemesini bekler. Birbirine çok benzeyen kayıtlar, gizli bilgiler ve gizlenmiş metinler reddedilir. `remember that …` dediğinizde cümle kendiliğinden kaydedilmez; inceleme için önerilir. `<private>` ile `</private>` arasındaki metin hiçbir zaman saklanmaz.
- **Okuyabilir, düzeltebilir ve saklayabilirsiniz.** Anılar, projenizde duran, kaynak ve tarih bilgisi içeren Markdown dosyalarıdır. İsterseniz bunları git ile izleyebilirsiniz. Eski bilgilerin geçerliliği sonlandırılır; üzerlerine yazılmaz.
- **Ajana ne gösterildiğini görürsünüz.** `stashpad shown`, ajanın önüne hangi anıların konduğunu ve kaç karakter gösterildiğini listeler. Durum satırı da inceleme kuyruğunu görünür tutar.
- **Çalışmaya devam eder.** Her proje için bir bellek deposu vardır; git worktree'leri aynı depoyu paylaşır. Eşzamanlı yazmalar için kilit, değişikliklerden önce anlık görüntüler ve neyin düzeltilmesi gerektiğini söyleyen `doctor` bulunur.

## Oturumun başı ve sonu

```bash
stashpad brief                  # short summary: pinned rules, newest memories, open handoff
stashpad recall "add a postgres migration"    # the few memories that clearly match a request (project first, then global)
stashpad decide "We use Postgres" --why "several workers write at once" --rejected SQLite   # a decision with its reason
stashpad handoff leave --text "Half done: auth. Next: tests."   # a note the next session reads once
stashpad sync-agents AGENTS.md  # put the brief in a file agents already read (no MCP needed)
```

Claude Code eklentisi bu işlemleri kancalarla yürütür: oturum başında ve bağlam sıkıştırıldıktan sonra, her istemde (her anı oturum başına bir kez), dosya düzenlenmeden önce (o dosyaya bağlı anılar, önce kararlar), düzenlemeden sonra (değişikliğin artık geçersiz kıldığı anılar) ve sıkıştırmadan önce ve oturum sonunda (dalı ve commit edilmemiş dosyaları içeren otomatik bir devir notu). Yarım kalan bir oturum, bir sonraki başlangıçta fark edilir. Ayrıntılar için [doğrulama kurallarına](VERIFY.md) ve [kanca rehberine](HOOKS.md) bakın.

Son iki kanca ayrıca `remember that …`, `from now on …`, `always …` veya `never …` gibi cümleleri (ve bunların Hollandaca karşılıklarını) insan incelemesini bekleyen bir tercih olarak kuyruğa alır. Kancaları proje bazında durdurmak için `stashpad hooks off`, durum satırı eklemek için `stashpad setup claude-code --status-line` kullanın. Ajanlar için [AGENT-GUIDE.md](../AGENT-GUIDE.md) dosyasını okuyun.

`stashpad recall`, istem kancasının ekleyeceği anıları getirir: önce proje deposundan, ardından genel depodan eşleşmeler; toplamda en fazla üç anı ve aynı anı bir oturumda yalnızca bir kez. `--json` çıktısındaki `stores` nesnesi, her eşleşmenin hangi depodan geldiğini (`project` veya `global`) gösterir. `--global` hâlâ yalnızca genel depo anlamına gelir.

Diğer tüm özellikler ve ayrıntılar için [İngilizce README'ye](../README.md) bakın.
