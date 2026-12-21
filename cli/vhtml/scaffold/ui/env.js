export default async ($mod, manager) => {
  manager.addAlias('/v', '/v', true)
  if (!manager.globals.$message) {
    await manager.loadModule('/v')
  }
}
