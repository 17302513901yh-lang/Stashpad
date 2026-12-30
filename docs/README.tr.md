Follows README version 0.9

# Stashpad

**Kullandığınız her yapay zekâ ajanı için tek bir yerel bellek.**

**Kaynakları belirtilmiş düz metin notları, ajanların yazdıkları için bir inceleme kuyruğu ve kodunuza göre yapılan kontroller.**

Ajanlar unutur: bağlam sıkıştırıldıktan sonra, bir sonraki oturumda ve başka bir uygulamayı açtığınızda. Stashpad önemli olanı projenizdeki düz metin dosyalarında (Markdown) saklar ve soran her ajana geri verir: Claude Code, Codex, OpenCode, Cursor, VS Code, Gemini CLI, Copilot CLI ve diğer tüm MCP istemcileri, hatta yalnızca kabuk kullanabilen ajanlar. Bulut, hesap veya model gerektirmez; Node 20 veya üzeri yeterlidir.

**0.9.0 ile gelen yenilik: bilgisayarınızdaki her ajan için tek bellek.** `stashpad connect` onu kullandığınız ajan uygulamalarına ekler, `stashpad sessions` başka bir uygulamada konuşulanları bulur, genel kurallarınız her istemciye ulaşır ve isterseniz arama, kendi bilgisayarınızdaki bir model sayesinde kelimeler farklı olsa da aynı anlama gelen notları bulabilir. Ayrıntılar için [değişiklik günlüğüne](../CHANGELOG.md) (İngilizce) bakın.

## Hızlı başlangıç

```bash
npm install -g stashpad
stashpad connect                # finds your agent apps and shows what it would add to their settings
stashpad connect --yes          # adds it, keeps a copy of each file, and checks that the server answers
```

İlk `connect` komutu ajan uygulamalarınızı bulur ve ayarlarına ne ekleyeceğini yalnızca gösterir. `--yes` eklendiğinde bunu uygular, değiştirdiği her dosyanın bir kopyasını saklar ve sunucunun yanıt verdiğini kontrol eder.

Beklenen çıktı: `The server answered with 11 tools.` (sunucu 11 araçla yanıt verdi). Ajan uygulamanızı yeniden başlatın ve şunu sorun: *"Bu proje hakkında ne hatırlıyorsun?"*

Stashpad 24 uygulamayı tanır ([liste](ANY-AGENT.md#connect-every-app-at-once)). `stashpad connect --undo --yes` eklediklerini geri alır. Bir şey çalışmazsa `stashpad doctor --client`, sunucuyu bir uygulamanın başlattığı gibi başlatır ve neyi düzeltmeniz gerektiğini söyler.

Claude Code kullanıyorsanız aşağıdaki kancaları da ekleyen eklentiyi kurabilirsiniz: önce `/plugin marketplace add laaielichter/stashpad`, ardından `/plugin install stashpad@stashpad`. [ReversePort eklenti mağazasında](../README.md#sister-tools) ise `stashpad@reverseport` adını kullanın.

Başka bir MCP uygulaması için `stashpad setup`, ayarlara yapıştıracağınız bölümü yazdırır. MCP olmadan da çalışır: komut çalıştırabilen her ajan `stashpad context`, `search`, `save` ve `brief` komutlarını kullanabilir.

## Ajanınız ne kazanır?

| Araç | Ne işe yarar? |
|---|---|
| `stashpad_context` | **Buradan başlayın.** Bir görevden önce bilinmesi gerekenler: kalıcı kurallar, dosyalar hakkında bilinenler, kararlar ve çözülmüş sorunlar; belirli bir uzunluk sınırı içinde |
| `stashpad_search` · `stashpad_get` · `stashpad_recent` · `stashpad_about` | Bir anıyı kelimelerle bulur, kaynağıyla birlikte okur, en yenileri veya bir adla ilgili her şeyi gösterir |
| `stashpad_sessions` | Bu projede daha önceki oturumlarda konuşulanlar; başka bir uygulamadakiler de dahil |
| `stashpad_save` · `stashpad_forget` | Bir anının eklenmesini veya sonlandırılmasını önerir. Onayı bir insan verir |
| `stashpad_handoff` | Bir sonraki oturuma not bırakır veya bekleyen notu alır |
| `stashpad_feedback` · `stashpad_timeline` | Bir anının yararlı, eskimiş veya yanlış olduğunu bildirir; belirli bir tarih civarında neler olduğunu gösterir |

- **Bir anının hâlâ doğru olup olmadığını bilir.** Her sonuç, kodun şu anki hâline göre belirlenmiş bir değerlendirme ve güven puanı taşır.
- **Yanıtlar kısa kalır.** Karakter sınırları vardır; notun tamamı yerine eşleşen satır gösterilir ve tek çağrıda birden fazla anı alınabilir.
- **Ne zaman bakması gerektiğini bilir.** Her istemciye ne zaman arama yapacağını, öneride bulunacağını veya devir notu bırakacağını anlatan birkaç satır verilir; bunun için ek bir beceri (skill) veya kanca (hook) kurmanız gerekmez.
- **Eski ve yeni istemciler birlikte çalışır.** MCP 2026-07-28 ve ondan önceki dört sürüm aynı bağlantıda desteklenir.

Ajanlar için: [AGENT-GUIDE.md](../AGENT-GUIDE.md) dosyasını veya kısa bir dizin için [llms.txt](../llms.txt) dosyasını okuyun.

## Siz ne kazanırsınız?

- **Sizden habersiz hiçbir şey belleğe girmez.** Ajanlardan, araçlardan ve web'den gelen notlar onayınızı bekler. Birbirine çok benzeyen kayıtlar, gizli bilgiler ve gizlenmiş metinler reddedilir. `<private>` ile `</private>` arasındaki metin hiçbir zaman saklanmaz.
- **Kurallarınız ajanın önünde kalır.** `stashpad pin`, önemli birkaç kuralı her özette tutar. Claude Code eklentisiyle bu kurallar `/compact` komutunun hemen ardından da geri gelir.
- **Okuyabilir, düzeltebilir ve saklayabilirsiniz.** Her anı, projenizde duran, kaynak ve tarih bilgisi içeren bir Markdown dosyasıdır. İsterseniz bunları git ile izleyebilirsiniz. Eski bilgiler silinmez; yalnızca artık geçerli olmadıkları belirtilir.
- **Kararlar nedenleriyle saklanır;** hangi seçeneğin elendiği de kaydedilir (`stashpad decide`). Çözülmüş sorunlarda neyin işe yaramadığı da kalır (`stashpad solved`).
- **Ajana ne gösterildiğini görürsünüz.** `stashpad shown`, ajana hangi anıların gösterildiğini listeler. `stashpad ui` ise inceleme, arama ve düzenleme yapabileceğiniz yerel bir sayfa açar.
- **Kod değiştiğinde bunu fark eden bellek.** Bir anıyı ilgili dosyalara bağladığınızda recall, dosya değişmişse `changed since saved` (kaydedildikten sonra değişti) bilgisini gösterir, yeniden adlandırılan dosyayı izler ve dosyaları silinmiş anıyı atlar. `stashpad verify`, her anıyı kodla (dosyalar, betikler, paketler, sürümler) ve daha yeni anılarla karşılaştırıp bir değerlendirme ve güven puanı verir. Kararlar, neden alındıkları ve hangi seçeneğin elendiği bilgisiyle saklanır (`stashpad decide`).
- **Çalışmaya devam eder.** Her proje için bir bellek deposu vardır; git worktree'leri aynı depoyu paylaşır. Eşzamanlı yazmalar için kilit, değişikliklerden önce anlık görüntüler ve isteğe bağlı [şifreleme](ENCRYPTION.md) bulunur.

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
