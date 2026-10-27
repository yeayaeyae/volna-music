interface Query {
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  isFetchNextPageError: boolean;
  fetchNextPage: () => Promise<unknown>;
}

/** «Показать ещё» под постраничным списком + сообщение об ошибке подгрузки. */
export function LoadMore({ query }: { query: Query }) {
  return (
    <>
      {query.hasNextPage && (
        <div className="toolbar toolbar--center">
          <button
            type="button"
            className="btn btn--secondary"
            disabled={query.isFetchingNextPage}
            onClick={() => void query.fetchNextPage()}
          >
            {query.isFetchingNextPage ? 'Загружаем…' : 'Показать ещё'}
          </button>
        </div>
      )}
      {query.isFetchNextPageError && (
        <p className="hint hint--error" role="alert">
          Не удалось загрузить следующую страницу. Нажмите «Показать ещё», чтобы повторить.
        </p>
      )}
    </>
  );
}
