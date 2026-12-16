# 방명록

검정·민트 재킷 일러스트에 친구들의 사인과 편지를 모으는 개인 방명록입니다. 재킷을 만든 사람이 입력한 이름은 등판에 마킹됩니다. 친구는 로그인 없이 선수 사인을 골라 편지를 남깁니다. 링크 방문자에게는 사인만 공개됩니다. 주인이 유니폼 생성 시 정한 4글자 비밀번호를 입력하면 편지 본문을 읽을 수 있습니다.

## Vercel에 올리기

1. [Supabase](https://supabase.com/dashboard)에서 프로젝트를 만들고 **SQL Editor → New query**에 `supabase/setup.sql` 전체를 붙여 넣어 실행합니다. Data API는 활성화 상태로 둡니다.
2. Supabase **Connect**에서 Project URL을 확인합니다. **Settings → API Keys**에서 `sb_secret_…` 키를 복사합니다.
3. ZIP을 풀고 GitHub 저장소에 올립니다. 저장소의 최상단에 `api/`, `public/`, `supabase/`, `vercel.json`, `package.json`이 있어야 합니다.
4. [Vercel](https://vercel.com/new)에서 저장소를 Import합니다. Framework Preset은 **Other**로 두고, Production 환경 변수에 다음 두 값을 입력합니다.

   | Name | Value |
   | --- | --- |
   | `SUPABASE_URL` | Supabase 프로젝트 URL |
   | `SUPABASE_SECRET_KEY` | Supabase의 `sb_secret_…` 키 |

5. **Deploy** 후 **Domains**에서 프로덕션 주소를 엽니다. 다른 브라우저에서 유니폼을 만들고 사인을 남긴 뒤, 비밀번호 입력 전후에 편지 본문이 달라지는지 확인하세요. 테스트 중 등록한 비밀번호를 잊으면 현재 앱에서 복구할 수 없습니다.

[Vercel 환경 변수](https://vercel.com/docs/environment-variables) · [Supabase API 키](https://supabase.com/docs/guides/api/api-keys)

## 편지 가리기

운영자는 Supabase SQL Editor에서 해당 사인의 `hidden`을 `true`로 변경할 수 있습니다. 그 사인과 편지 본문이 숨겨집니다.

```sql
select id, name from doran_private.jerseys;
select jersey, slot, signature, created_at from doran_private.notes order by created_at desc;
-- 위 조회에서 확인한 UUID와 번호로 바꿔 실행합니다.
-- update doran_private.notes set hidden = true where jersey = 'UUID' and slot = 1;
```

재킷은 검정 바탕과 민트 스티치를 참고한 일러스트입니다. 입력한 이름과 사인은 그림 위에 화면 요소로 배치됩니다.

사인 참고 이미지 [도란](https://media.bunjang.co.kr/product/383173478_1_1768914022_w1200.jpg) · [카나비](https://www.cardhobby.com.cn/market/item/72376045) · [쇼메이커](https://globalbunjang.com/product/415266309) · [스매쉬 DK 입단 이미지](https://thethao247.vn/489-dk-smash-toi-rat-mong-cho-ngay-tai-ngo-t1-tren-san-dau-d398797.html) · [딜라이트](https://m.bunjang.co.kr/products/441440279)
