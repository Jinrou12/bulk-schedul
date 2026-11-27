import { NextRequest, NextResponse } from "next/server";
import {
  addProfileBrandChannel,
  autoAssignPoolProxiesToUnassignedProfiles,
  closeStudioChromeProfile,
  createStudioChromeProfile,
  deleteStudioChromeProfile,
  getStudioBrowserStatus,
  importProxiesToPool,
  launchOrFocusStudioChrome,
  listProxyPoolWithAssignments,
  removeProfileBrandChannel,
  removeProxyFromPool,
  selectProfileBrandChannel,
  testProxyServer,
  updateStudioChromeProfile,
  uploadItemsViaStudioBrowser,
  type StudioBrowserUploadItem,
  type StudioLogEvent,
} from "@/lib/youtube-studio-browser";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const profileId = request.nextUrl.searchParams.get("profileId") || undefined;
    const refreshIp = request.nextUrl.searchParams.get("refreshIp") === "1";
    const status = await getStudioBrowserStatus(profileId, refreshIp);
    return NextResponse.json(status);
  } catch (err: unknown) {
    return NextResponse.json(
      {
        browserRunning: false,
        loggedIn: false,
        needsLogin: true,
        profiles: [],
        error: err instanceof Error ? err.message : "Failed to inspect Chrome Studio",
      },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const action = String(body?.action || "status");
    const profileId =
      typeof body?.profileId === "string" && body.profileId.trim()
        ? body.profileId.trim()
        : undefined;

    if (action === "open" || action === "launch") {
      const openSwitchAccount = Boolean(body?.openSwitchAccount);
      const status = await launchOrFocusStudioChrome(profileId, {
        openSwitchAccount,
      });
      return NextResponse.json(status);
    }

    if (action === "close") {
      const status = await closeStudioChromeProfile(profileId);
      return NextResponse.json(status);
    }

    if (action === "status" || action === "check_ip") {
      const status = await getStudioBrowserStatus(profileId, action === "check_ip");
      return NextResponse.json(status);
    }

    if (action === "select_brand_channel") {
      if (!profileId || typeof body?.channelId !== "string" || !body.channelId.trim()) {
        return NextResponse.json(
          { error: "សូមជ្រើសរើស Profile និង Brand Channel ឱ្យបានត្រឹមត្រូវ!" },
          { status: 400 }
        );
      }
      selectProfileBrandChannel(profileId, body.channelId.trim());
      const status = await getStudioBrowserStatus(profileId, false);
      return NextResponse.json(status);
    }

    if (action === "add_brand_channel") {
      if (!profileId || typeof body?.channelInput !== "string" || !body.channelInput.trim()) {
        return NextResponse.json(
          { error: "សូមបញ្ចូល Link ឆានែល (studio.youtube.com/channel/UC...) ឬ Channel ID!" },
          { status: 400 }
        );
      }
      addProfileBrandChannel(
        profileId,
        body.channelInput.trim(),
        typeof body?.channelName === "string" ? body.channelName : undefined
      );
      const status = await getStudioBrowserStatus(profileId, false);
      return NextResponse.json(status);
    }

    if (action === "remove_brand_channel") {
      if (!profileId || typeof body?.channelId !== "string" || !body.channelId.trim()) {
        return NextResponse.json(
          { error: "សូមជ្រើសរើស Brand Channel ដែលចង់ដកចេញ!" },
          { status: 400 }
        );
      }
      removeProfileBrandChannel(profileId, body.channelId.trim());
      const status = await getStudioBrowserStatus(profileId, false);
      return NextResponse.json(status);
    }

    if (action === "create_profile") {
      const label = String(body?.label || "").trim();
      const proxyServer =
        typeof body?.proxyServer === "string" ? body.proxyServer : null;
      const proxyRotateUrl =
        typeof body?.proxyRotateUrl === "string" ? body.proxyRotateUrl : null;
      const autoAssignFromPool = body?.autoAssignFromPool !== false;
      const created = createStudioChromeProfile(
        label,
        proxyServer,
        autoAssignFromPool,
        proxyRotateUrl
      );
      const status = await getStudioBrowserStatus(created.id, false);
      return NextResponse.json({ created, ...status });
    }

    if (action === "update_profile") {
      if (!profileId) {
        return NextResponse.json(
          { error: "សូមជ្រើសរើស Profile ដែលចង់កែ!" },
          { status: 400 }
        );
      }
      const label = typeof body?.label === "string" ? body.label : undefined;
      const proxyServer =
        body?.proxyServer === null || typeof body?.proxyServer === "string"
          ? body.proxyServer
          : undefined;
      const proxyRotateUrl =
        body?.proxyRotateUrl === null || typeof body?.proxyRotateUrl === "string"
          ? body.proxyRotateUrl
          : undefined;
      updateStudioChromeProfile(profileId, { label, proxyServer, proxyRotateUrl });
      const status = await getStudioBrowserStatus(profileId, false);
      return NextResponse.json(status);
    }

    if (action === "import_proxy_pool") {
      const rawText = String(body?.rawText || "");
      const imported = importProxiesToPool(rawText);
      const status = await getStudioBrowserStatus(profileId, false);
      return NextResponse.json({ imported, ...status });
    }

    if (action === "remove_proxy_pool") {
      const proxyId = String(body?.proxyId || "").trim();
      if (!proxyId) {
        return NextResponse.json({ error: "សូមជ្រើស Proxy ដែលចង់លុប!" }, { status: 400 });
      }
      removeProxyFromPool(proxyId);
      const status = await getStudioBrowserStatus(profileId, false);
      return NextResponse.json(status);
    }

    if (action === "auto_assign_proxies") {
      const assigned = autoAssignPoolProxiesToUnassignedProfiles();
      const status = await getStudioBrowserStatus(profileId, false);
      return NextResponse.json({ assigned, ...status });
    }

    if (action === "test_proxy") {
      let targetProxy = typeof body?.proxyServer === "string" ? body.proxyServer.trim() : "";
      const proxyId = typeof body?.proxyId === "string" ? body.proxyId.trim() : "";
      if (!targetProxy && proxyId) {
        const pool = listProxyPoolWithAssignments();
        const found = pool.find((p) => p.id === proxyId);
        if (!found) {
          return NextResponse.json({ error: "រកមិនឃើញ Proxy នេះក្នុង Pool ទេ!" }, { status: 404 });
        }
        targetProxy = found.proxyUrl;
      }
      if (!targetProxy) {
        return NextResponse.json({ error: "សូមបញ្ចូល Proxy ដើម្បីតេស្ត!" }, { status: 400 });
      }
      const testResult = await testProxyServer(targetProxy, 9000);
      const status = await getStudioBrowserStatus(profileId, false);
      return NextResponse.json({ testResult, ...status });
    }

    if (action === "delete_profile") {
      if (!profileId) {
        return NextResponse.json(
          { error: "សូមជ្រើសរើស Profile ដែលចង់លុប!" },
          { status: 400 }
        );
      }
      const remaining = deleteStudioChromeProfile(profileId);
      const status = await getStudioBrowserStatus(remaining[0]?.id, false);
      return NextResponse.json(status);
    }

    if (action === "upload") {
      const items = (body?.items || []) as StudioBrowserUploadItem[];
      const pauseBeforePublish = Boolean(body?.pauseBeforePublish);
      const silentBackground = body?.silentBackground !== false;
      const streamMode = Boolean(body?.stream);
      const targetChannelId =
        typeof body?.targetChannelId === "string" && body.targetChannelId.trim()
          ? body.targetChannelId.trim()
          : null;
      const batchDelayRangeSec: [number, number] | undefined =
        Array.isArray(body?.batchDelayRangeSec) &&
        body.batchDelayRangeSec.length === 2 &&
        typeof body.batchDelayRangeSec[0] === "number" &&
        typeof body.batchDelayRangeSec[1] === "number"
          ? [body.batchDelayRangeSec[0], body.batchDelayRangeSec[1]]
          : undefined;

      if (!Array.isArray(items) || items.length === 0) {
        return NextResponse.json(
          { error: "មិនមានវីដេអូសម្រាប់បង្ហោះទេ។" },
          { status: 400 }
        );
      }

      if (streamMode) {
        const encoder = new TextEncoder();
        const stream = new ReadableStream({
          async start(controller) {
            const sendLine = (obj: Record<string, unknown>) => {
              try {
                controller.enqueue(encoder.encode(`${JSON.stringify(obj)}\n`));
              } catch {
                // client disconnected
              }
            };

            try {
              const { results, errors, channelName, profileLabel } =
                await uploadItemsViaStudioBrowser(items, {
                  pauseBeforePublish,
                  silentBackground,
                  profileId,
                  targetChannelId,
                  batchDelayRangeSec,
                  onLog: (event: StudioLogEvent) => {
                    sendLine({ type: "log", event });
                  },
                });

              sendLine({
                type: "result",
                channelName,
                profileLabel,
                results,
                errors,
                summary: {
                  total: items.length,
                  succeeded: results.length,
                  failed: errors.length,
                },
              });
            } catch (err: unknown) {
              sendLine({
                type: "error",
                error:
                  err instanceof Error
                    ? err.message
                    : "Studio Browser upload failed",
              });
            } finally {
              try {
                controller.close();
              } catch {
                // ignore
              }
            }
          },
        });

        return new Response(stream, {
          headers: {
            "Content-Type": "application/x-ndjson; charset=utf-8",
            "Cache-Control": "no-cache, no-transform",
            Connection: "keep-alive",
          },
        });
      }

      const { results, errors, channelName, profileLabel } =
        await uploadItemsViaStudioBrowser(items, {
          pauseBeforePublish,
          silentBackground,
          profileId,
          targetChannelId,
          batchDelayRangeSec,
        });

      return NextResponse.json({
        channelName,
        profileLabel,
        results,
        errors,
        summary: {
          total: items.length,
          succeeded: results.length,
          failed: errors.length,
        },
      });
    }

    return NextResponse.json({ error: `Unknown action: ${action}` }, { status: 400 });
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Studio Browser request failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
