declare namespace chrome {
  namespace runtime {
    interface MessageSender {
      tab?: tabs.Tab;
      frameId?: number;
      id?: string;
      url?: string;
    }

    interface LastError {
      message?: string;
    }

    const lastError: LastError | undefined;

    function getURL(path: string): string;

    function getPlatformInfo(): Promise<{ os: string }>;

    function sendMessage<TReq = unknown, TRes = unknown>(message: TReq): Promise<TRes>;

    const onInstalled: {
      addListener(callback: () => void): void;
    };

    const onStartup: {
      addListener(callback: () => void): void;
    };

    const onMessage: {
      addListener(
        callback: (
          message: unknown,
          sender: MessageSender,
          sendResponse: (response?: unknown) => void,
        ) => boolean | void,
      ): void;
      removeListener(
        callback: (
          message: unknown,
          sender: MessageSender,
          sendResponse: (response?: unknown) => void,
        ) => boolean | void,
      ): void;
    };
  }

  namespace i18n {
    function getUILanguage(): string;
  }

  namespace dom {
    function openOrClosedShadowRoot(element: HTMLElement): ShadowRoot | null;
  }

  namespace alarms {
    interface Alarm {
      name: string;
    }

    function create(name: string, info: { periodInMinutes: number }): Promise<void>;

    const onAlarm: {
      addListener(callback: (alarm: Alarm) => void): void;
    };
  }

  namespace tabs {
    interface Tab {
      id?: number;
      windowId?: number;
      url?: string;
      title?: string;
      active?: boolean;
      discarded?: boolean;
    }

    function query(queryInfo: { active?: boolean; currentWindow?: boolean }): Promise<Tab[]>;
    function sendMessage<TReq = unknown, TRes = unknown>(tabId: number, message: TReq): Promise<TRes>;
    function captureVisibleTab(
      windowId: number,
      options: { format: 'png' | 'jpeg'; quality?: number },
    ): Promise<string>;
    function create(createProperties: { url: string }): Promise<Tab>;
  }

  namespace scripting {
    interface InjectionTarget {
      tabId: number;
      allFrames?: boolean;
    }

    function executeScript(injection: {
      target: InjectionTarget;
      files?: string[];
      world?: 'ISOLATED' | 'MAIN';
    }): Promise<unknown[]>;
  }

  namespace storage {
    interface StorageArea {
      get(keys?: string | string[] | Record<string, unknown>): Promise<Record<string, unknown>>;
      set(items: Record<string, unknown>): Promise<void>;
      remove(keys: string | string[]): Promise<void>;
    }

    const local: StorageArea;

    const onChanged: {
      addListener(callback: (changes: Record<string, unknown>, area: string) => void): void;
    };
  }

  namespace commands {
    interface Command {
      name?: string;
      description?: string;
      shortcut?: string;
    }

    function getAll(): Promise<Command[]>;

    const onCommand: {
      addListener(callback: (command: string, tab?: tabs.Tab) => void): void;
    };
  }

  namespace contextMenus {
    interface OnClickData {
      menuItemId: string | number;
    }

    function removeAll(callback?: () => void): void;
    function create(
      createProperties: {
        id: string;
        title: string;
        contexts?: string[];
      },
      callback?: () => void,
    ): string | number;

    const onClicked: {
      addListener(callback: (info: OnClickData, tab?: tabs.Tab) => void): void;
    };
  }
}
