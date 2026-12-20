import PageView from './view';

export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<JSX.Element> {
  return <PageView params={await params} />;
}
